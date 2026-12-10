package services

import (
	"archive/zip"
	"os"
	"path/filepath"
	"testing"
	"unicode/utf16"
)

func TestSegment(t *testing.T) {
	text := `Mr. Smith went to Washington. He said, "Hello!" Then he left… "Why?" she asked. J. R. R. Tolkien wrote it. Done`
	got := Segment([]TextBlock{{Start: 10, Text: text}, {Start: 200, Text: "Chapter One"}, {Start: 300, Text: "   "}})
	want := []string{
		"Mr. Smith went to Washington.",
		`He said, "Hello!"`,
		"Then he left…",
		`"Why?" she asked.`,
		"J. R. R. Tolkien wrote it.",
		"Done",
		"Chapter One",
	}
	if len(got) != len(want) {
		t.Fatalf("got %d sentences: %+v", len(got), got)
	}
	u := utf16.Encode([]rune(text))
	for i, s := range got {
		if s.Text != want[i] || s.Index != i {
			t.Errorf("sentence %d = %q, want %q", i, s.Text, want[i])
		}
		if s.Start >= 200 {
			continue
		}
		if sub := string(utf16.Decode(u[s.Start-10 : s.End-10])); sub != s.Text {
			t.Errorf("sentence %d offsets give %q", i, sub)
		}
	}
	if got[6].Start != 200 || got[6].End != 211 {
		t.Errorf("heading offsets = %d..%d", got[6].Start, got[6].End)
	}
}

func TestSegmentHeadingNumbers(t *testing.T) {
	got := Segment([]TextBlock{{Text: "1. Before Dawn"}, {Text: "IV. The Stranger"}, {Text: "It cost 5. Then more."}})
	want := []string{"1. Before Dawn", "IV. The Stranger", "It cost 5.", "Then more."}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for i := range want {
		if got[i].Text != want[i] {
			t.Errorf("sentence %d = %q, want %q", i, got[i].Text, want[i])
		}
	}
}

func TestSegmentUTF16Offsets(t *testing.T) {
	// An emoji is two UTF-16 units; the DOM counts it that way.
	got := Segment([]TextBlock{{Start: 0, Text: "Hi 😀. Next one."}})
	if len(got) != 2 || got[0].End != 6 || got[1].Start != 7 {
		t.Fatalf("got %+v", got)
	}
}

func sampleEPUB(t *testing.T) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "sample.epub")
	f, _ := os.Create(p)
	zw := zip.NewWriter(f)
	add := func(name, body string) { w, _ := zw.Create(name); w.Write([]byte(body)) }
	add("mimetype", "application/epub+zip")
	add("META-INF/container.xml", `<container><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
	add("content.opf", `<package version="3.0"><metadata><title>Sample</title><creator>Someone</creator></metadata>
<manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
<item id="cv" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`)
	add("c1.xhtml", `<html><body><p>One.</p></body></html>`)
	add("c2.xhtml", `<html><body><p>Two.</p></body></html>`)
	add("cover.jpg", "JPEG")
	zw.Close()
	f.Close()
	return p
}

func TestLibraryAndAnnotations(t *testing.T) {
	t.Setenv("EPUBREADER_DATA_DIR", t.TempDir())
	core, err := NewCore(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer core.Shutdown()
	lib, book := NewLibrary(core), NewBook(core)

	src := sampleEPUB(t)
	res, err := lib.Import([]string{src, src + ".missing.epub", "notes.txt"})
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Imported) != 1 || len(res.Errors) != 2 {
		t.Fatalf("import result = %+v", res)
	}
	e := res.Imported[0]
	if e.Title != "Sample" || e.Author != "Someone" || e.CoverURL == "" {
		t.Errorf("entry = %+v", e)
	}
	if res2, _ := lib.Import([]string{src}); len(res2.Duplicate) != 1 || len(res2.Imported) != 0 {
		t.Errorf("re-import = %+v", res2)
	}

	ob, err := book.Open(e.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(ob.Spine) != 2 || ob.Position != nil {
		t.Fatalf("opened = %+v", ob)
	}
	ch, err := book.GetChapter(e.ID, "c2.xhtml#x")
	if err != nil || ch.Index != 1 || ch.HTML != "<p>Two.</p>" {
		t.Fatalf("chapter = %+v, %v", ch, err)
	}

	prog := NewProgress(core)
	if err := prog.Save(ProgressInput{BookID: e.ID, Href: "c2.xhtml", Offset: 2, Fraction: 0.5, Percent: 0.75}); err != nil {
		t.Fatal(err)
	}
	ob, _ = book.Open(e.ID)
	if ob.Position == nil || ob.Position.Href != "c2.xhtml" || ob.Position.Offset != 2 || ob.Percent != 0.75 {
		t.Errorf("position = %+v %v", ob.Position, ob.Percent)
	}

	hl := NewHighlight(core)
	h1, err := hl.Save(HighlightInput{BookID: e.ID, Href: "c1.xhtml", Start: 0, End: 3, Text: "One", Color: "nope"})
	if err != nil || h1.Color != "yellow" || h1.ChapterIndex != 0 {
		t.Fatalf("highlight = %+v, %v", h1, err)
	}
	h2, _ := hl.Save(HighlightInput{BookID: e.ID, Href: "c2.xhtml", Start: 0, End: 3, Text: "Two", Color: "blue"})
	if _, err := hl.SetColor(h1.ID, "green"); err != nil {
		t.Fatal(err)
	}
	list, _ := hl.List(e.ID)
	if len(list) != 2 || list[0].ID != h2.ID || list[1].Color != "green" {
		t.Errorf("highlights = %+v", list)
	}
	if _, err := hl.Save(HighlightInput{BookID: e.ID, Href: "nope.xhtml", Start: 0, End: 1}); err == nil {
		t.Error("saved a highlight in an unknown chapter")
	}

	bm := NewBookmark(core)
	bm.Save(BookmarkInput{BookID: e.ID, Href: "c2.xhtml", Offset: 1, Label: "later"})
	bm.Save(BookmarkInput{BookID: e.ID, Href: "c1.xhtml", Offset: 9, Label: "earlier"})
	marks, _ := bm.List(e.ID)
	if len(marks) != 2 || marks[0].Label != "earlier" {
		t.Errorf("bookmarks = %+v", marks)
	}

	st := NewSettings(core)
	st.Set("theme", "dark")
	st.Set("theme", "sepia")
	if all, _ := st.GetAll(); all["theme"] != "sepia" {
		t.Errorf("settings = %v", all)
	}

	books, _ := lib.List()
	if len(books) != 1 || books[0].Progress != 0.75 {
		t.Errorf("library = %+v", books)
	}
	if err := lib.Remove(e.ID); err != nil {
		t.Fatal(err)
	}
	if list, _ := hl.List(e.ID); len(list) != 0 {
		t.Errorf("highlights survived removal: %+v", list)
	}
}

func TestTTSController(t *testing.T) {
	t.Setenv("EPUBREADER_DATA_DIR", t.TempDir())
	core, err := NewCore(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer core.Shutdown()
	tts := NewTTS(core)
	if tts.Status().Available {
		t.Error("TTS reported available with no model installed")
	}
	blocks := []TextBlock{{Start: 0, Text: "One. Two. Three."}}
	st, err := tts.Play(PlayRequest{BookID: 1, Href: "c1", Blocks: blocks, From: 5})
	if err != nil || st.Index != 1 || st.State != "playing" || st.Count != 3 {
		t.Fatalf("play = %+v, %v", st, err)
	}
	tts.SentenceDone(st.Session, 0) // stale index: ignored
	if tts.State().Index != 1 {
		t.Fatal("stale SentenceDone advanced the queue")
	}
	tts.SentenceDone(st.Session, 1)
	if s := tts.State(); s.Index != 2 {
		t.Fatalf("after done: %+v", s)
	}
	if s := tts.Pause(); s.State != "paused" {
		t.Fatalf("pause: %+v", s)
	}
	s := tts.Skip(-5)
	if s.Index != 0 || s.State != "playing" || s.Session == st.Session {
		t.Fatalf("skip: %+v", s)
	}
	if s := tts.SetSpeed(5); s.Speed != 2 {
		t.Fatalf("speed clamp: %+v", s)
	}
	// Selection read-aloud stops at the selection's end.
	st, _ = tts.Play(PlayRequest{Blocks: blocks, From: 0, Until: 7})
	if st.Count != 2 {
		t.Fatalf("until: %+v", st)
	}
	tts.SentenceDone(st.Session, 0)
	tts.SentenceDone(st.Session, 1)
	if s := tts.State(); s.State != "idle" {
		t.Fatalf("end: %+v", s)
	}
}

func TestAboutLicenses(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("EPUBREADER_DATA_DIR", dir)
	core, err := NewCore(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer core.Shutdown()
	if got := NewAbout(core, "MIT", "notices").Licenses(); len(got) != 2 {
		t.Fatalf("without model: %+v", got)
	}
	m := filepath.Join(dir, "models", "tiny-voca")
	os.MkdirAll(filepath.Join(m, "licenses"), 0o755)
	os.WriteFile(filepath.Join(m, modelFile), []byte("GGUF"), 0o644)
	os.WriteFile(filepath.Join(m, "LICENSE"), []byte("Apache"), 0o644)
	os.WriteFile(filepath.Join(m, "licenses", "LICENSE.cmudict"), []byte("CMU"), 0o644)
	got := NewAbout(core, "MIT", "notices").Licenses()
	if len(got) != 4 || got[2].Text != "Apache" || got[3].Title != "tiny-voca data: LICENSE.cmudict" {
		t.Fatalf("with model: %+v", got)
	}
}
