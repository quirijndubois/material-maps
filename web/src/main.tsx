import { render } from "preact";
import { setWorkerUrl } from "maplibre-gl";
// The map's worker, as its own file: bundled, MapLibre can't find it next to itself.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/700.css";
import "./styles.css";
import { App } from "./App";

setWorkerUrl(workerUrl);

render(<App />, document.getElementById("app")!);
