import { useEffect, useMemo, useState } from "preact/hooks";
import { loadSettings, saveSettings, type Settings } from "./settings";
import { applyScheme, scheme } from "./theme";
import { setDistanceUnits } from "./geo";
import { MapScreen } from "./MapScreen";
import { Toasts } from "./ui/common";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

export function App() {
  const [settings, setSettings] = useState(loadSettings);
  const [prefersDark, setPrefersDark] = useState(systemDark.matches);
  useEffect(() => {
    const onChange = () => setPrefersDark(systemDark.matches);
    systemDark.addEventListener("change", onChange);
    return () => systemDark.removeEventListener("change", onChange);
  }, []);
  const dark = settings.appearance === "System" ? prefersDark : settings.appearance === "Dark";
  const colors = useMemo(() => scheme(dark), [dark]);
  const darkMap = settings.mapColors === "MatchApp" ? dark : settings.mapColors === "Dark";
  // The map's own colors come from the same scheme as the app's, light or dark.
  const mapColors = useMemo(() => (darkMap === dark ? colors : scheme(darkMap)), [darkMap, dark, colors]);
  applyScheme(colors, dark);
  setDistanceUnits(settings.units);
  const onSettingsChange = (s: Settings) => {
    setSettings(s);
    saveSettings(s);
  };
  return (
    <>
      <MapScreen settings={settings} onSettingsChange={onSettingsChange} darkMap={darkMap} colors={colors} mapColors={mapColors} />
      <Toasts />
    </>
  );
}
