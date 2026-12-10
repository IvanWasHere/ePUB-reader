export namespace epub {
	
	export class TOCEntry {
	    title: string;
	    href: string;
	    children: TOCEntry[];
	
	    static createFrom(source: any = {}) {
	        return new TOCEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.href = source["href"];
	        this.children = this.convertValues(source["children"], TOCEntry);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace services {
	
	export class BookEntry {
	    id: number;
	    title: string;
	    author: string;
	    coverUrl: string;
	    progress: number;
	    importedAt: number;
	    lastReadAt: number;
	
	    static createFrom(source: any = {}) {
	        return new BookEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.author = source["author"];
	        this.coverUrl = source["coverUrl"];
	        this.progress = source["progress"];
	        this.importedAt = source["importedAt"];
	        this.lastReadAt = source["lastReadAt"];
	    }
	}
	export class BookmarkInput {
	    bookId: number;
	    href: string;
	    offset: number;
	    fraction: number;
	    label: string;
	
	    static createFrom(source: any = {}) {
	        return new BookmarkInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.offset = source["offset"];
	        this.fraction = source["fraction"];
	        this.label = source["label"];
	    }
	}
	export class BookmarkItem {
	    id: number;
	    bookId: number;
	    href: string;
	    chapterTitle: string;
	    chapterIndex: number;
	    offset: number;
	    fraction: number;
	    label: string;
	    createdAt: number;
	
	    static createFrom(source: any = {}) {
	        return new BookmarkItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.chapterTitle = source["chapterTitle"];
	        this.chapterIndex = source["chapterIndex"];
	        this.offset = source["offset"];
	        this.fraction = source["fraction"];
	        this.label = source["label"];
	        this.createdAt = source["createdAt"];
	    }
	}
	export class ChapterContent {
	    href: string;
	    index: number;
	    title: string;
	    html: string;
	
	    static createFrom(source: any = {}) {
	        return new ChapterContent(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.href = source["href"];
	        this.index = source["index"];
	        this.title = source["title"];
	        this.html = source["html"];
	    }
	}
	export class HighlightInput {
	    bookId: number;
	    href: string;
	    start: number;
	    end: number;
	    text: string;
	    color: string;
	
	    static createFrom(source: any = {}) {
	        return new HighlightInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.start = source["start"];
	        this.end = source["end"];
	        this.text = source["text"];
	        this.color = source["color"];
	    }
	}
	export class HighlightItem {
	    id: number;
	    bookId: number;
	    href: string;
	    chapterTitle: string;
	    chapterIndex: number;
	    start: number;
	    end: number;
	    text: string;
	    color: string;
	    createdAt: number;
	
	    static createFrom(source: any = {}) {
	        return new HighlightItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.chapterTitle = source["chapterTitle"];
	        this.chapterIndex = source["chapterIndex"];
	        this.start = source["start"];
	        this.end = source["end"];
	        this.text = source["text"];
	        this.color = source["color"];
	        this.createdAt = source["createdAt"];
	    }
	}
	export class ImportError {
	    path: string;
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new ImportError(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.message = source["message"];
	    }
	}
	export class ImportResult {
	    imported: BookEntry[];
	    duplicate: BookEntry[];
	    errors: ImportError[];
	
	    static createFrom(source: any = {}) {
	        return new ImportResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.imported = this.convertValues(source["imported"], BookEntry);
	        this.duplicate = this.convertValues(source["duplicate"], BookEntry);
	        this.errors = this.convertValues(source["errors"], ImportError);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class LicenseText {
	    title: string;
	    text: string;
	
	    static createFrom(source: any = {}) {
	        return new LicenseText(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.title = source["title"];
	        this.text = source["text"];
	    }
	}
	export class Position {
	    href: string;
	    offset: number;
	    fraction: number;
	
	    static createFrom(source: any = {}) {
	        return new Position(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.href = source["href"];
	        this.offset = source["offset"];
	        this.fraction = source["fraction"];
	    }
	}
	export class SpineEntry {
	    index: number;
	    href: string;
	    title: string;
	    chapterId: number;
	    linear: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SpineEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.href = source["href"];
	        this.title = source["title"];
	        this.chapterId = source["chapterId"];
	        this.linear = source["linear"];
	    }
	}
	export class OpenedBook {
	    id: number;
	    title: string;
	    author: string;
	    language: string;
	    spine: SpineEntry[];
	    toc: epub.TOCEntry[];
	    position?: Position;
	    percent: number;
	
	    static createFrom(source: any = {}) {
	        return new OpenedBook(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.author = source["author"];
	        this.language = source["language"];
	        this.spine = this.convertValues(source["spine"], SpineEntry);
	        this.toc = this.convertValues(source["toc"], epub.TOCEntry);
	        this.position = this.convertValues(source["position"], Position);
	        this.percent = source["percent"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TextBlock {
	    start: number;
	    text: string;
	
	    static createFrom(source: any = {}) {
	        return new TextBlock(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.start = source["start"];
	        this.text = source["text"];
	    }
	}
	export class PlayRequest {
	    client: string;
	    bookId: number;
	    href: string;
	    blocks: TextBlock[];
	    from: number;
	    until: number;
	
	    static createFrom(source: any = {}) {
	        return new PlayRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.client = source["client"];
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.blocks = this.convertValues(source["blocks"], TextBlock);
	        this.from = source["from"];
	        this.until = source["until"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class PlaybackState {
	    session: number;
	    client: string;
	    state: string;
	    bookId: number;
	    href: string;
	    index: number;
	    count: number;
	    voice: string;
	    speed: number;
	
	    static createFrom(source: any = {}) {
	        return new PlaybackState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.session = source["session"];
	        this.client = source["client"];
	        this.state = source["state"];
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.index = source["index"];
	        this.count = source["count"];
	        this.voice = source["voice"];
	        this.speed = source["speed"];
	    }
	}
	
	export class ProgressInput {
	    bookId: number;
	    href: string;
	    offset: number;
	    fraction: number;
	    percent: number;
	
	    static createFrom(source: any = {}) {
	        return new ProgressInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.bookId = source["bookId"];
	        this.href = source["href"];
	        this.offset = source["offset"];
	        this.fraction = source["fraction"];
	        this.percent = source["percent"];
	    }
	}
	
	export class TTSStatus {
	    available: boolean;
	    reason: string;
	    engine: string;
	    voices: string[];
	    modelUrl: string;
	    engineUrl: string;
	
	    static createFrom(source: any = {}) {
	        return new TTSStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.available = source["available"];
	        this.reason = source["reason"];
	        this.engine = source["engine"];
	        this.voices = source["voices"];
	        this.modelUrl = source["modelUrl"];
	        this.engineUrl = source["engineUrl"];
	    }
	}

}

