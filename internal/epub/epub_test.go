package epub

import (
	"archive/zip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// writeEPUB writes a zip with the given files (mimetype first) and returns its path.
func writeEPUB(t *testing.T, files map[string]string, order []string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "book.epub")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.CreateHeader(&zip.FileHeader{Name: "mimetype", Method: zip.Store})
	w.Write([]byte("application/epub+zip"))
	for _, name := range order {
		w, _ := zw.Create(name)
		w.Write([]byte(files[name]))
	}
	zw.Close()
	f.Close()
	return p
}

const container = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`

func epub3Files() (map[string]string, []string) {
	files := map[string]string{
		"META-INF/container.xml": container,
		"OEBPS/content.opf": `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>  The   Test Book </dc:title>
    <dc:creator>Ada Writer</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/>
    <item id="img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`,
		"OEBPS/nav.xhtml": `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>
  <li><a href="text/ch1.xhtml">Part One</a>
    <ol><li><a href="text/ch1.xhtml#s1">Section &amp; One</a></li></ol>
  </li>
  <li><a href="text/ch%202.xhtml">Part Two</a></li>
</ol></nav>
<nav epub:type="landmarks"><ol><li><a href="text/ch1.xhtml">Start</a></li></ol></nav>
</body></html>`,
		"OEBPS/text/ch1.xhtml": `<?xml version="1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title/><link rel="stylesheet" href="../s.css"/><script>alert(1)</script></head>
<body><h1 id="s1">Chapter 1</h1><div class="sep"/><p onclick="x()">Hello <img src="../images/cover.png"/> world.</p>
<p><a href="ch%202.xhtml#end">next</a> <a href="https://example.com">web</a></p></body></html>`,
		"OEBPS/text/ch 2.xhtml":  `<html><body><p id="end">The end.</p></body></html>`,
		"OEBPS/images/cover.png": "PNG",
	}
	return files, []string{"META-INF/container.xml", "OEBPS/content.opf", "OEBPS/nav.xhtml", "OEBPS/text/ch1.xhtml", "OEBPS/text/ch 2.xhtml", "OEBPS/images/cover.png"}
}

func TestOpenEPUB3(t *testing.T) {
	files, order := epub3Files()
	b, err := Open(writeEPUB(t, files, order))
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if b.Metadata.Title != "The Test Book" || b.Metadata.Author != "Ada Writer" {
		t.Errorf("metadata = %+v", b.Metadata)
	}
	if len(b.Spine) != 2 || b.Spine[1].Href != "OEBPS/text/ch 2.xhtml" {
		t.Fatalf("spine = %+v", b.Spine)
	}
	if len(b.TOC) != 2 || b.TOC[0].Title != "Part One" || len(b.TOC[0].Children) != 1 ||
		b.TOC[0].Children[0].Title != "Section & One" || b.TOC[0].Children[0].Href != "OEBPS/text/ch1.xhtml#s1" {
		t.Fatalf("toc = %+v", b.TOC)
	}
	if got := b.CoverHref(); got != "OEBPS/images/cover.png" {
		t.Errorf("cover = %q", got)
	}

	ch, err := b.RenderChapter("OEBPS/text/ch1.xhtml", func(p string) string { return "/r/" + p })
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"<script", "onclick", "<link", "alert"} {
		if strings.Contains(ch.HTML, bad) {
			t.Errorf("rendered HTML contains %q:\n%s", bad, ch.HTML)
		}
	}
	for _, want := range []string{
		`src="/r/OEBPS/images/cover.png"`,
		`href="#epub:OEBPS/text/ch 2.xhtml#end"`,
		`data-external="true"`,
		`<h1 id="s1">Chapter 1</h1>`,
		`world.</p>`, // the self-closing <div/> must not swallow the paragraph
	} {
		if !strings.Contains(ch.HTML, want) {
			t.Errorf("rendered HTML lacks %q:\n%s", want, ch.HTML)
		}
	}
	if strings.Contains(ch.HTML, `<div class="sep"><p`) {
		t.Errorf("self-closing div swallowed content:\n%s", ch.HTML)
	}
}

func TestOpenEPUB2NCX(t *testing.T) {
	files := map[string]string{
		"META-INF/container.xml": container,
		"OEBPS/content.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>Old Book</dc:title><dc:creator>A</dc:creator><dc:creator>B</dc:creator>
    <meta name="cover" content="cov"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="c1.html" media-type="application/xhtml+xml"/>
    <item id="cov" href="c.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine toc="ncx"><itemref idref="c1"/></spine>
</package>`,
		"OEBPS/toc.ncx": `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
  <navPoint id="n1"><navLabel><text>One</text></navLabel><content src="c1.html"/>
    <navPoint id="n2"><navLabel><text>One.A</text></navLabel><content src="c1.html#a"/></navPoint>
  </navPoint></navMap></ncx>`,
		"OEBPS/c1.html": `<html><body><p>x</p></body></html>`,
		"OEBPS/c.jpg":   "JPG",
	}
	b, err := Open(writeEPUB(t, files, []string{"META-INF/container.xml", "OEBPS/content.opf", "OEBPS/toc.ncx", "OEBPS/c1.html", "OEBPS/c.jpg"}))
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if b.Metadata.Author != "A, B" {
		t.Errorf("author = %q", b.Metadata.Author)
	}
	if len(b.TOC) != 1 || b.TOC[0].Children[0].Href != "OEBPS/c1.html#a" {
		t.Fatalf("toc = %+v", b.TOC)
	}
	if b.CoverHref() != "OEBPS/c.jpg" {
		t.Errorf("cover = %q", b.CoverHref())
	}
}

func TestRejectsDRM(t *testing.T) {
	files, order := epub3Files()
	files["META-INF/encryption.xml"] = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>`
	order = append(order, "META-INF/encryption.xml")
	if _, err := Open(writeEPUB(t, files, order)); err != ErrDRM {
		t.Fatalf("err = %v, want ErrDRM", err)
	}
}

func TestResolve(t *testing.T) {
	cases := [][3]string{
		{"OEBPS/text/a.xhtml", "../img/x.png", "OEBPS/img/x.png"},
		{"OEBPS/text/a.xhtml", "#f", "OEBPS/text/a.xhtml#f"},
		{"content.opf", "a%20b.xhtml", "a b.xhtml"},
		{"x/y.html", "http://e.com/z", "http://e.com/z"},
	}
	for _, c := range cases {
		if got := Resolve(c[0], c[1]); got != c[2] {
			t.Errorf("Resolve(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

// EPUB 3 package documents put content inside <meta> elements; an HTML-style
// parser treats <meta> as void and rejects the closing tag (regression).
func TestOpenEPUB3MetaWithContent(t *testing.T) {
	files, order := epub3Files()
	files["OEBPS/content.opf"] = `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title id="t">Stop Something in One Hour</dc:title>
    <meta property="title-type" refines="#t">main</meta>
    <dc:creator id="c1">A. Writer</dc:creator>
    <meta id="role1" property="role" refines="#c1" scheme="marc:relators">aut</meta>
    <meta property="dcterms:modified">2026-11-05T20:00:00Z</meta>
    <meta content="img" name="cover"/>
    <meta property="schema:accessibilitySummary">Long text
      over two lines.</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="img" href="images/cover.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`
	// A nav document with sloppy HTML (unclosed <br>) still parses.
	files["OEBPS/nav.xhtml"] = `<html xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"><title>Contents</title></head>
<body><nav epub:type="toc"><h1>Contents<br></h1><ol><li><a href="text/ch1.xhtml">Chapter One</a></li></ol></nav></body></html>`
	b, err := Open(writeEPUB(t, files, order))
	if err != nil {
		t.Fatal(err)
	}
	defer b.Close()
	if b.Metadata.Title != "Stop Something in One Hour" || b.Metadata.Author != "A. Writer" {
		t.Errorf("metadata = %+v", b.Metadata)
	}
	if b.CoverHref() != "OEBPS/images/cover.png" {
		t.Errorf("cover = %q", b.CoverHref())
	}
	if len(b.TOC) != 1 || b.TOC[0].Title != "Chapter One" {
		t.Errorf("toc = %+v", b.TOC)
	}
}
