// Writes python/digifarm/crops.json from src/engine/crops.js so both engines share one
// parameter table. Run after editing crop parameters: npm run params
import { writeFileSync } from 'node:fs';
import { CROPS } from '../src/engine/crops.js';

writeFileSync(new URL('../python/digifarm/crops.json', import.meta.url), JSON.stringify(CROPS, null, 2));
console.log(`Wrote ${Object.keys(CROPS).length} crops to python/digifarm/crops.json`);
