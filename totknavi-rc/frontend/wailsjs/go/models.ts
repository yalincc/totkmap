export namespace main {
	
	export class OverlayConfig {
	    source: string;
	    x: number;
	    y: number;
	    width: number;
	    height: number;
	    opacity: number;
	    clickThrough: boolean;
	    syncDisplay: boolean;
	    shape: string;
	    hotkey: string;
	
	    static createFrom(source: any = {}) {
	        return new OverlayConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.source = source["source"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.width = source["width"];
	        this.height = source["height"];
	        this.opacity = source["opacity"];
	        this.clickThrough = source["clickThrough"];
	        this.syncDisplay = source["syncDisplay"];
	        this.shape = source["shape"];
	        this.hotkey = source["hotkey"];
	    }
	}
	export class OverlayStatus {
	    open: boolean;
	    visible: boolean;
	    locked: boolean;
	    clickThrough: boolean;
	    url: string;
	    actualSource: string;
	    browser: string;
	    hotkeyOk: boolean;
	    error?: string;
	    config: OverlayConfig;
	
	    static createFrom(source: any = {}) {
	        return new OverlayStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.open = source["open"];
	        this.visible = source["visible"];
	        this.locked = source["locked"];
	        this.clickThrough = source["clickThrough"];
	        this.url = source["url"];
	        this.actualSource = source["actualSource"];
	        this.browser = source["browser"];
	        this.hotkeyOk = source["hotkeyOk"];
	        this.error = source["error"];
	        this.config = this.convertValues(source["config"], OverlayConfig);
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

