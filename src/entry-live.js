import { start, notConfigured } from './main.jsx';
import { firebaseStore } from './store-firebase.js';
const { firebase, emulator } = window.TRACKER || {};
if (firebase?.apiKey) start(firebaseStore(firebase, emulator)); else notConfigured();
