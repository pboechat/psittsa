// Injected into pages to handle audio playback via DOM (required because MV3 service workers
// cannot reliably keep an HTMLAudioElement alive). We receive messages from background and
// manage an <audio> element.

// Placeholder for future page-integrated features (highlight text, show progress, etc.)
// Playback logic moved entirely to offscreen document to avoid CSP restrictions.
