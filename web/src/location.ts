/** A fix from the browser's location service. */
export interface Fix {
  lat: number;
  lon: number;
  /** Meters. */
  accuracy: number;
  /** Degrees from north, where the device is going; null when standing still or unknown. */
  course: number | null;
  /** Meters a second; null when unknown. */
  speed: number | null;
  time: number;
}

type Listener = (fix: Fix) => void;

/**
 * The user's location, from the browser. It's asked for once, like a maps app does on first
 * start; after that the browser remembers the answer.
 */
export const Location = {
  last: null as Fix | null,
  listeners: new Set<Listener>(),
  watch: null as number | null,
  denied: false,
  highAccuracy: false,

  /** Starts listening, which asks for permission the first time. */
  start(highAccuracy = false, onError?: (denied: boolean) => void) {
    if (!("geolocation" in navigator)) {
      onError?.(false);
      return;
    }
    if (this.watch != null && this.highAccuracy === highAccuracy) return;
    if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
    this.highAccuracy = highAccuracy;
    this.watch = navigator.geolocation.watchPosition(
      (p) => {
        this.denied = false;
        const fix: Fix = {
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: p.coords.accuracy,
          course: p.coords.heading != null && !Number.isNaN(p.coords.heading) && (p.coords.speed ?? 0) > 0.5 ? p.coords.heading : null,
          speed: p.coords.speed,
          time: p.timestamp,
        };
        this.last = fix;
        for (const l of this.listeners) l(fix);
      },
      (e) => {
        if (e.code === e.PERMISSION_DENIED) {
          this.denied = true;
          if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
          this.watch = null;
        }
        onError?.(e.code === e.PERMISSION_DENIED);
      },
      // GPS once a second while navigating; otherwise whatever the browser has, which saves battery.
      { enableHighAccuracy: highAccuracy, maximumAge: highAccuracy ? 0 : 5000, timeout: 30_000 },
    );
  },

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  },

  /** Whether permission was given before, so the location can be shown without asking. */
  async granted(): Promise<boolean> {
    try {
      return (await navigator.permissions.query({ name: "geolocation" as PermissionName })).state === "granted";
    } catch {
      return false;
    }
  },
};

/**
 * Which way the device points, in degrees from north, smoothed, from its compass where it has
 * one. iPhones ask for permission first, which has to come from a tap.
 */
export const Compass = {
  heading: null as number | null,
  listening: false,
  listeners: new Set<(h: number) => void>(),

  async start() {
    if (this.listening) return;
    const request = (DeviceOrientationEvent as any)?.requestPermission;
    if (typeof request === "function") {
      try {
        if ((await request()) !== "granted") return;
      } catch {
        return;
      }
    }
    this.listening = true;
    const onOrientation = (e: DeviceOrientationEvent & { webkitCompassHeading?: number }) => {
      let h: number | null = null;
      if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;
      else if (e.absolute && e.alpha != null) h = (360 - e.alpha) % 360;
      if (h == null) return;
      // Turning by the shortest way, a little at a time, so it doesn't jitter.
      if (this.heading == null) this.heading = h;
      else this.heading = (this.heading + (((h - this.heading + 540) % 360) - 180) * 0.25 + 360) % 360;
      for (const l of this.listeners) l(this.heading);
    };
    if ("ondeviceorientationabsolute" in (window as any)) window.addEventListener("deviceorientationabsolute" as any, onOrientation);
    else window.addEventListener("deviceorientation", onOrientation);
  },

  subscribe(l: (h: number) => void) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  },
};

/**
 * Speaks navigation instructions with the browser's text-to-speech, in the browser's language,
 * falling back to English if there's no voice for it.
 */
export const Voice = {
  say(text: string) {
    if (!("speechSynthesis" in window) || !text.trim()) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || "en";
    speechSynthesis.speak(u);
  },
  stop() {
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  },
};

/** Keeps the screen on while navigating, where the browser allows. */
export const WakeLock = {
  lock: null as any,
  wanted: false,
  async set(on: boolean) {
    this.wanted = on;
    if (on && !this.lock && "wakeLock" in (navigator as any)) {
      try {
        this.lock = await (navigator as any).wakeLock.request("screen");
        this.lock.addEventListener("release", () => (this.lock = null));
      } catch {
        // Not allowed now; tried again when the page is shown.
      }
    } else if (!on && this.lock) {
      await this.lock.release().catch(() => {});
      this.lock = null;
    }
  },
};

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && WakeLock.wanted) WakeLock.set(true);
});
