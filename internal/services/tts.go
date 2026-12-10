package services

import (
	"errors"
	"io/fs"
	"sync"
)

// The tiny-voca engine files, served to the web view under /tts/.
const (
	modelFile  = "tiny-voca.gguf"
	engineFile = "tiny-voca.js"
)

// prefetchLimit caps how many sentences ahead the synthesizer may prepare;
// it bounds memory and CPU on long chapters.
const prefetchLimit = 2

// TTS is the narration controller. It owns the sentence queue, the
// playback state and the tts:* events. Synthesis itself is done by the
// tiny-voca engine running on-device in a background worker of the web
// view; it reports back through SentenceDone/SentenceFailed.
//
// Events:
//
//	tts:state    PlaybackState            on every state change
//	tts:sentence SentenceEvent            the sentence to speak now
//	tts:ended    {session}                the queue finished
//	tts:error    {session, message}       synthesis failed; playback stopped
type TTS struct {
	core *Core

	mu        sync.Mutex
	session   int64
	state     string // idle | playing | paused
	sentences []Sentence
	idx       int
	bookID    int64
	href      string
	client    string // the window that started this narration plays it
	voice     string
	speed     float64
}

// NewTTS creates the TTS controller.
func NewTTS(c *Core) *TTS { return &TTS{core: c, state: "idle", voice: "F2", speed: 1} }

// TTSStatus says whether narration is available.
type TTSStatus struct {
	Available bool     `json:"available"`
	Reason    string   `json:"reason"`
	Engine    string   `json:"engine"`
	Voices    []string `json:"voices"`
	ModelURL  string   `json:"modelUrl"`
	EngineURL string   `json:"engineUrl"`
}

// PlayRequest starts narration of a chapter. Blocks are the chapter's text
// blocks; narration starts at the first sentence ending after From (a
// UTF-16 offset in the chapter text). If Until > 0, narration stops at the
// sentence containing that offset (used for "Read aloud" on a selection).
type PlayRequest struct {
	Client string      `json:"client"` // id of the requesting window
	BookID int64       `json:"bookId"`
	Href   string      `json:"href"`
	Blocks []TextBlock `json:"blocks"`
	From   int         `json:"from"`
	Until  int         `json:"until"`
}

// PlaybackState is broadcast as tts:state.
type PlaybackState struct {
	Session int64   `json:"session"`
	Client  string  `json:"client"`
	State   string  `json:"state"`
	BookID  int64   `json:"bookId"`
	Href    string  `json:"href"`
	Index   int     `json:"index"`
	Count   int     `json:"count"`
	Voice   string  `json:"voice"`
	Speed   float64 `json:"speed"`
}

// QueuedSentence is a sentence the synthesizer may prepare in advance.
type QueuedSentence struct {
	Index int    `json:"index"`
	Text  string `json:"text"`
}

// SentenceEvent is broadcast as tts:sentence.
type SentenceEvent struct {
	Session  int64            `json:"session"`
	Client   string           `json:"client"`
	BookID   int64            `json:"bookId"`
	Href     string           `json:"href"`
	Index    int              `json:"index"`
	Count    int              `json:"count"`
	Start    int              `json:"start"`
	End      int              `json:"end"`
	Text     string           `json:"text"`
	Voice    string           `json:"voice"`
	Speed    float64          `json:"speed"`
	Upcoming []QueuedSentence `json:"upcoming"`
}

// Status reports whether the tiny-voca engine and weights are installed.
func (t *TTS) Status() TTSStatus {
	st := TTSStatus{Engine: "tiny-voca", Voices: []string{"F2", "M2"}, ModelURL: "/tts/" + modelFile, EngineURL: "/tts/" + engineFile}
	mfs := t.core.modelFS()
	if mfs != nil {
		if _, err := fs.Stat(mfs, modelFile); err != nil {
			mfs = nil // folder present (e.g. .gitkeep) but nothing installed
		}
	}
	if mfs == nil {
		st.Reason = "The tiny-voca model is not installed. Run scripts/fetch-tiny-voca.sh and rebuild."
		return st
	}
	for _, f := range []string{modelFile, engineFile, "text.js", "dizione/engine.js"} {
		if _, err := fs.Stat(mfs, f); err != nil {
			st.Reason = "The tiny-voca install is incomplete (" + f + " is missing). Run scripts/fetch-tiny-voca.sh."
			return st
		}
	}
	st.Available = true
	return st
}

// Play segments the text and starts narrating from req.From.
func (t *TTS) Play(req PlayRequest) (PlaybackState, error) {
	sentences := Segment(req.Blocks)
	first := -1
	for i, s := range sentences {
		if s.End > req.From {
			first = i
			break
		}
	}
	if first < 0 {
		return t.State(), errors.New("nothing to read from here")
	}
	last := len(sentences)
	if req.Until > 0 {
		for i := first; i < len(sentences); i++ {
			if sentences[i].Start < req.Until {
				last = i + 1
			}
		}
	}
	t.mu.Lock()
	t.session++
	t.sentences = sentences[:last]
	t.idx = first
	t.bookID, t.href, t.client = req.BookID, req.Href, req.Client
	t.state = "playing"
	st, ev := t.stateLocked(), t.sentenceLocked()
	t.mu.Unlock()

	t.core.emit("tts:state", st)
	t.core.emit("tts:sentence", ev)
	return st, nil
}

// Pause pauses narration.
func (t *TTS) Pause() PlaybackState { return t.setState("playing", "paused") }

// Resume resumes paused narration.
func (t *TTS) Resume() PlaybackState { return t.setState("paused", "playing") }

// Stop ends narration and clears the queue.
func (t *TTS) Stop() PlaybackState {
	t.mu.Lock()
	if t.state == "idle" {
		st := t.stateLocked()
		t.mu.Unlock()
		return st
	}
	t.session++
	t.state = "idle"
	t.sentences = nil
	st := t.stateLocked()
	t.mu.Unlock()
	t.core.emit("tts:state", st)
	return st
}

// Skip moves by delta sentences (negative goes back) and keeps playing.
func (t *TTS) Skip(delta int) PlaybackState {
	t.mu.Lock()
	if t.state == "idle" || len(t.sentences) == 0 {
		st := t.stateLocked()
		t.mu.Unlock()
		return st
	}
	t.idx = min(max(t.idx+delta, 0), len(t.sentences)-1)
	t.session++ // drop audio already prepared for the old position
	t.state = "playing"
	st, ev := t.stateLocked(), t.sentenceLocked()
	t.mu.Unlock()
	t.core.emit("tts:state", st)
	t.core.emit("tts:sentence", ev)
	return st
}

// SetVoice selects the tiny-voca voice (F2 or M2) for the next sentences.
func (t *TTS) SetVoice(voice string) PlaybackState {
	if voice != "F2" && voice != "M2" {
		voice = "F2"
	}
	t.mu.Lock()
	t.voice = voice
	st := t.stateLocked()
	t.mu.Unlock()
	t.core.emit("tts:state", st)
	return st
}

// SetSpeed sets the speaking rate, clamped to 0.75x–2x.
func (t *TTS) SetSpeed(speed float64) PlaybackState {
	t.mu.Lock()
	t.speed = min(max(speed, 0.75), 2)
	st := t.stateLocked()
	t.mu.Unlock()
	t.core.emit("tts:state", st)
	return st
}

// SentenceDone is called by the player when a sentence finished playing.
// Stale calls (old session or index) are ignored.
func (t *TTS) SentenceDone(session int64, index int) {
	t.mu.Lock()
	if session != t.session || index != t.idx || t.state == "idle" {
		t.mu.Unlock()
		return
	}
	t.idx++
	if t.idx >= len(t.sentences) {
		t.state = "idle"
		t.sentences = nil
		st := t.stateLocked()
		t.mu.Unlock()
		t.core.emit("tts:ended", map[string]any{"session": session, "bookId": st.BookID, "href": st.Href})
		t.core.emit("tts:state", st)
		return
	}
	ev := t.sentenceLocked()
	t.mu.Unlock()
	t.core.emit("tts:sentence", ev)
}

// SentenceFailed is called by the player when synthesis failed.
func (t *TTS) SentenceFailed(session int64, index int, message string) {
	t.mu.Lock()
	stale := session != t.session
	t.mu.Unlock()
	if stale {
		return
	}
	t.Stop()
	t.core.emit("tts:error", map[string]any{"session": session, "message": message})
}

// State returns the current playback state.
func (t *TTS) State() PlaybackState {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.stateLocked()
}

func (t *TTS) setState(from, to string) PlaybackState {
	t.mu.Lock()
	if t.state != from {
		st := t.stateLocked()
		t.mu.Unlock()
		return st
	}
	t.state = to
	st := t.stateLocked()
	t.mu.Unlock()
	t.core.emit("tts:state", st)
	return st
}

func (t *TTS) stateLocked() PlaybackState {
	return PlaybackState{Session: t.session, Client: t.client, State: t.state, BookID: t.bookID, Href: t.href, Index: t.idx, Count: len(t.sentences), Voice: t.voice, Speed: t.speed}
}

func (t *TTS) sentenceLocked() SentenceEvent {
	s := t.sentences[t.idx]
	ev := SentenceEvent{Session: t.session, Client: t.client, BookID: t.bookID, Href: t.href, Index: t.idx, Count: len(t.sentences),
		Start: s.Start, End: s.End, Text: s.Text, Voice: t.voice, Speed: t.speed, Upcoming: []QueuedSentence{}}
	for i := t.idx + 1; i < len(t.sentences) && i <= t.idx+prefetchLimit; i++ {
		ev.Upcoming = append(ev.Upcoming, QueuedSentence{Index: i, Text: t.sentences[i].Text})
	}
	return ev
}
