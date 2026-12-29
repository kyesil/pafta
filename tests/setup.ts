// The KML reader uses the browser's DOMParser; node has none, so tests borrow one.
import { DOMParser } from "@xmldom/xmldom";

if (!("DOMParser" in globalThis)) Object.assign(globalThis, { DOMParser });
