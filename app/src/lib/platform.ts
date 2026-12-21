/**
 * True on the phone (the Android build), or in the browser preview with `?phone` in the address.
 * The phone gets a bottom bar instead of the sidebar, and hides the screens that are for the computer.
 */
export const isPhone = /Android/i.test(navigator.userAgent) || new URLSearchParams(window.location.search).has("phone");
