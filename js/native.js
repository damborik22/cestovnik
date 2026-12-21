// Differences between the web app (Safari / home screen) and the iOS app
// (Capacitor). Kept in one place so the rest of the code stays the same.

const cap = window.Capacitor;

// true inside the iOS app, false in the browser
export const isNative = !!cap?.isNativePlatform?.();

// The iOS app is served from capacitor://localhost, so files that live only on
// the website (the offline map) need the site's full address.
const SITE = 'https://damborik22.github.io/cestovnik/';

export function siteUrl(path) {
  return isNative ? new URL(path, SITE).href : path;
}

// Native plugin by name, or null in the browser.
export function plugin(name) {
  return isNative ? cap.Plugins?.[name] ?? null : null;
}
