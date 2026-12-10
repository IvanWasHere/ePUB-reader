package services

import (
	"strings"
	"unicode"
	"unicode/utf16"
)

// TextBlock is one block of chapter text (a paragraph, heading, list item).
// Start is the block's offset in the chapter's text content, counted in
// UTF-16 code units as the DOM counts them.
type TextBlock struct {
	Start int    `json:"start"`
	Text  string `json:"text"`
}

// Sentence is a unit of narration. Start and End are UTF-16 offsets into
// the chapter's text content.
type Sentence struct {
	Index int    `json:"index"`
	Start int    `json:"start"`
	End   int    `json:"end"`
	Text  string `json:"text"`
}

var abbreviations = map[string]bool{
	"mr": true, "mrs": true, "ms": true, "dr": true, "prof": true, "sr": true, "jr": true,
	"st": true, "vs": true, "etc": true, "no": true, "inc": true, "ltd": true, "co": true,
	"e.g": true, "i.e": true, "a.m": true, "p.m": true, "fig": true, "vol": true, "ch": true,
	"pp": true, "p": true, "mt": true, "gen": true, "col": true, "capt": true, "lt": true,
}

func isTerminator(r rune) bool { return r == '.' || r == '!' || r == '?' || r == '…' }
func isCloser(r rune) bool {
	return strings.ContainsRune("\"')]»”’", r)
}
func isOpener(r rune) bool { return strings.ContainsRune("\"'([«“‘", r) }

// Segment splits text blocks into sentences. Blocks are never joined, so a
// heading without punctuation stays its own sentence.
func Segment(blocks []TextBlock) []Sentence {
	var out []Sentence
	for _, b := range blocks {
		runes := []rune(b.Text)
		// u16[i] is the UTF-16 offset of runes[i] within the block.
		u16 := make([]int, len(runes)+1)
		for i, r := range runes {
			u16[i+1] = u16[i] + len(utf16.Encode([]rune{r}))
		}
		add := func(from, to int) {
			for from < to && unicode.IsSpace(runes[from]) {
				from++
			}
			for to > from && unicode.IsSpace(runes[to-1]) {
				to--
			}
			if from >= to {
				return
			}
			text := string(runes[from:to])
			if !strings.ContainsFunc(text, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }) {
				return
			}
			out = append(out, Sentence{Index: len(out), Start: b.Start + u16[from], End: b.Start + u16[to], Text: strings.Join(strings.Fields(text), " ")})
		}
		start := 0
		for i := 0; i < len(runes); i++ {
			if !isTerminator(runes[i]) {
				continue
			}
			end := i + 1
			for end < len(runes) && (isTerminator(runes[end]) || isCloser(runes[end])) {
				end++
			}
			if end < len(runes) && !unicode.IsSpace(runes[end]) {
				i = end - 1
				continue
			}
			// What follows the spaces must start a new sentence.
			j := end
			for j < len(runes) && unicode.IsSpace(runes[j]) {
				j++
			}
			for j < len(runes) && isOpener(runes[j]) {
				j++
			}
			if j < len(runes) && !(unicode.IsUpper(runes[j]) || unicode.IsDigit(runes[j])) {
				i = end - 1
				continue
			}
			if runes[i] == '.' && end == i+1 && (isAbbreviation(runes[start:i]) || isNumbering(runes[start:i])) {
				continue
			}
			add(start, end)
			start = end
			i = end - 1
		}
		add(start, len(runes))
	}
	return out
}

// isAbbreviation reports whether the text before a full stop ends in a known
// abbreviation or a single capital letter (an initial).
func isAbbreviation(before []rune) bool {
	k := len(before)
	for k > 0 && (unicode.IsLetter(before[k-1]) || before[k-1] == '.') {
		k--
	}
	word := string(before[k:])
	if word == "" {
		return false
	}
	w := []rune(word)
	if len(w) == 1 && unicode.IsUpper(w[0]) {
		return true
	}
	return abbreviations[strings.ToLower(word)]
}

// isNumbering reports whether the text so far is only a heading or list
// number such as "1", "12" or "IV" (as in "1. Before Dawn").
func isNumbering(before []rune) bool {
	w := strings.TrimSpace(string(before))
	if w == "" || len([]rune(w)) > 5 {
		return false
	}
	return strings.Trim(w, "0123456789") == "" || strings.Trim(w, "IVXLCivxlc") == ""
}
