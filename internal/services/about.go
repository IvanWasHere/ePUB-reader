package services

import (
	"io/fs"
	"path"
	"sort"
)

// About exposes the app's license and the third-party notices.
type About struct {
	core    *Core
	license string
	notices string
}

// NewAbout creates the About service with the texts embedded in the binary.
func NewAbout(c *Core, license, notices string) *About {
	return &About{core: c, license: license, notices: notices}
}

// LicenseText is one license document shown in the app.
type LicenseText struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

// Licenses returns the app license, the third-party notices and the
// licenses installed with the tiny-voca model.
func (a *About) Licenses() []LicenseText {
	out := []LicenseText{
		{Title: "EPUB Reader (MIT)", Text: a.license},
		{Title: "Third-party notices", Text: a.notices},
	}
	mfs := a.core.modelFS()
	if mfs == nil {
		return out
	}
	if b, err := fs.ReadFile(mfs, "LICENSE"); err == nil {
		out = append(out, LicenseText{Title: "tiny-voca (Apache-2.0)", Text: string(b)})
	}
	names, _ := fs.Glob(mfs, "licenses/*")
	sort.Strings(names)
	for _, n := range names {
		if b, err := fs.ReadFile(mfs, n); err == nil {
			out = append(out, LicenseText{Title: "tiny-voca data: " + path.Base(n), Text: string(b)})
		}
	}
	return out
}
