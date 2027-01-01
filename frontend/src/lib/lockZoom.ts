/**
 * Stop pinch zoom on phones. This also works in older Android WebView
 * builds that ignore the viewport user-scalable flag.
 * Photo viewer and DP editor use their own pinch handlers, so they keep working.
 */
export function lockPageZoom() {
  // Android / Chrome: block two-finger pinch zoom.
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1) {
        event.preventDefault();
      }
    },
    { passive: false }
  );

  // iOS Safari: block its own pinch gesture events.
  const blockGesture = (event: Event) => event.preventDefault();
  document.addEventListener("gesturestart", blockGesture, { passive: false });
  document.addEventListener("gesturechange", blockGesture, { passive: false });
  document.addEventListener("gestureend", blockGesture, { passive: false });

  // Desktop touchpads: block Ctrl + wheel zoom.
  window.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) {
        event.preventDefault();
      }
    },
    { passive: false }
  );
}
