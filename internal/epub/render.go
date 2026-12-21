package epub

import (
	"bytes"
	"net/url"
	"regexp"
	"strings"

	"golang.org/x/net/html"
	"golang.org/x/net/html/atom"
)

// Chapter is a chapter body ready to be placed into the reading surface.
type Chapter struct {
	HTML  string `json:"html"`
	Title string `json:"title"`
}

// selfClosing matches XHTML self-closing tags such as <div/> or <title/>,
// which the HTML parser would otherwise treat as open elements.
var selfClosing = regexp.MustCompile(`<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?/>`)

var voidElements = map[string]bool{
	"area": true, "base": true, "br": true, "col": true, "embed": true, "hr": true,
	"img": true, "input": true, "link": true, "meta": true, "param": true,
	"source": true, "track": true, "wbr": true,
}

// RenderChapter turns the XHTML at href into sanitized body HTML.
//
// resourceURL maps an archive path to a URL the web view can load (images,
// fonts, audio). Links to other parts of the book become
// href="#epub:<archive path>#<fragment>" so the reader can handle them, and
// external links get data-external so they can be opened in the OS browser.
// Scripts, styles, classes, forms, iframes and event handler attributes are removed;
// the reader applies its own typography and themes.
func (b *Book) RenderChapter(href string, resourceURL func(string) string) (Chapter, error) {
	raw, err := b.ReadFile(href)
	if err != nil {
		return Chapter{}, err
	}
	src := selfClosing.ReplaceAllStringFunc(string(raw), func(m string) string {
		sub := selfClosing.FindStringSubmatch(m)
		name := strings.ToLower(sub[1])
		if voidElements[name] || strings.Contains(name, ":") {
			return m
		}
		return "<" + sub[1] + sub[2] + "></" + sub[1] + ">"
	})
	doc, err := html.Parse(strings.NewReader(src))
	if err != nil {
		return Chapter{}, err
	}
	var body, title *html.Node
	var find func(*html.Node)
	find = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch n.DataAtom {
			case atom.Body:
				if body == nil {
					body = n
				}
			case atom.Title:
				if title == nil {
					title = n
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			find(c)
		}
	}
	find(doc)
	if body == nil {
		return Chapter{}, nil
	}
	sanitize(body, href, resourceURL)

	var buf bytes.Buffer
	for c := body.FirstChild; c != nil; c = c.NextSibling {
		if err := html.Render(&buf, c); err != nil {
			return Chapter{}, err
		}
	}
	ch := Chapter{HTML: buf.String()}
	if title != nil && title.FirstChild != nil {
		ch.Title = clean(title.FirstChild.Data)
	}
	return ch, nil
}

var droppedElements = map[atom.Atom]bool{
	atom.Script: true, atom.Style: true, atom.Link: true, atom.Iframe: true,
	atom.Object: true, atom.Embed: true, atom.Form: true, atom.Input: true,
	atom.Button: true, atom.Select: true, atom.Textarea: true, atom.Meta: true,
	atom.Base: true, atom.Noscript: true,
}

func sanitize(n *html.Node, chapterHref string, resourceURL func(string) string) {
	for c := n.FirstChild; c != nil; {
		next := c.NextSibling
		if c.Type == html.CommentNode {
			n.RemoveChild(c)
		} else if c.Type == html.ElementNode {
			if droppedElements[c.DataAtom] {
				n.RemoveChild(c)
			} else {
				cleanAttrs(c, chapterHref, resourceURL)
				sanitize(c, chapterHref, resourceURL)
			}
		}
		c = next
	}
}

func cleanAttrs(n *html.Node, chapterHref string, resourceURL func(string) string) {
	out := n.Attr[:0]
	external := false
	for _, a := range n.Attr {
		key := strings.ToLower(a.Key)
		if strings.HasPrefix(key, "on") || key == "style" && strings.Contains(strings.ToLower(a.Val), "expression(") {
			continue
		}
		switch {
		case key == "src" || key == "poster" ||
			(key == "href" && (a.Namespace == "xlink" || n.Data == "image")) ||
			(a.Namespace == "xlink" && key == "href"):
			a.Val = mapResource(a.Val, chapterHref, resourceURL)
		case key == "srcset":
			continue
		case key == "class":
			// The book's stylesheets are not loaded, so its classes could only
			// clash with the reader's own (a nested "chapter" was laid out as
			// two pages inside each page).
			continue
		case key == "href" && n.DataAtom == atom.A:
			v := strings.TrimSpace(a.Val)
			if u, err := url.Parse(v); err == nil && u.Scheme != "" {
				if u.Scheme == "javascript" {
					continue
				}
				external = true
			} else {
				a.Val = "#epub:" + Resolve(chapterHref, v)
			}
		case key == "id":
			// Keep ids so in-book anchors can be scrolled to.
		}
		out = append(out, a)
	}
	n.Attr = out
	if external {
		n.Attr = append(n.Attr, html.Attribute{Key: "data-external", Val: "true"})
	}
}

func mapResource(v, chapterHref string, resourceURL func(string) string) string {
	v = strings.TrimSpace(v)
	if v == "" || strings.HasPrefix(v, "data:") {
		return v
	}
	if u, err := url.Parse(v); err == nil && u.Scheme != "" {
		// Remote resources are not loaded: the reader stays offline.
		return ""
	}
	p := Resolve(chapterHref, v)
	if i := strings.IndexByte(p, '#'); i >= 0 {
		p = p[:i]
	}
	return resourceURL(p)
}
