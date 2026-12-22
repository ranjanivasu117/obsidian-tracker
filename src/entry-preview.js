import { start } from './main.jsx';
import { previewStore } from './store-preview.js';
start(previewStore(JSON.parse(document.getElementById('seed-data').textContent)));
