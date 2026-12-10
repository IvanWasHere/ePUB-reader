package main

import (
	"context"
	"embed"
	"io/fs"
	"log"

	"epubreader/internal/services"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

//go:embed all:frontend/dist
var assets embed.FS

// models holds the tiny-voca engine and weights (see models/README.md).
//
//go:embed all:models
var models embed.FS

//go:embed LICENSE
var licenseText string

//go:embed THIRD_PARTY_NOTICES.md
var noticesText string

// Window icon on Linux (macOS and Windows take theirs from the app bundle / exe).
//
//go:embed build/linux/icon.png
var linuxIcon []byte

func main() {
	modelFS, _ := fs.Sub(models, "models")
	core, err := services.NewCore(modelFS)
	if err != nil {
		log.Fatalf("start: %v", err)
	}

	err = wails.Run(&options.App{
		Title:     "EPUB Reader",
		Width:     1280,
		Height:    820,
		MinWidth:  720,
		MinHeight: 480,
		AssetServer: &assetserver.Options{
			Assets:     assets,
			Middleware: core.Middleware,
		},
		BackgroundColour: &options.RGBA{R: 250, G: 249, B: 246, A: 1},
		DragAndDrop: &options.DragAndDrop{
			EnableFileDrop:     true,
			DisableWebViewDrop: true,
		},
		OnStartup:  func(ctx context.Context) { core.Startup(ctx) },
		OnShutdown: func(context.Context) { core.Shutdown() },
		Bind: []interface{}{
			services.NewLibrary(core),
			services.NewBook(core),
			services.NewHighlight(core),
			services.NewBookmark(core),
			services.NewProgress(core),
			services.NewSettings(core),
			services.NewTTS(core),
			services.NewAbout(core, licenseText, noticesText),
		},
		Linux: &linux.Options{Icon: linuxIcon, ProgramName: "epubreader"},
		Mac: &mac.Options{
			About: &mac.AboutInfo{Title: "EPUB Reader", Message: "Offline EPUB reader with on-device tiny-voca narration."},
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
