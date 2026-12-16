/**
 * Universal Video/Audio Link Import Configuration
 *
 * To connect your own extraction backend server later:
 * 1. Set API_ENDPOINT to your backend route (e.g. "https://api.yourdomain.com/extract-audio")
 * 2. Set DEMO_MODE to false
 */
export const API_ENDPOINT = 'https://studio-audio-backend.onrender.com/extract-audio';

export const DEMO_MODE = false;

export const LINK_IMPORT_TIMEOUT_MS = 90000;
