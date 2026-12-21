import { pairVeluxGateway, discoverVeluxGateway } from './velux-homekit.mjs';

const pin = process.argv[2];
const disc = await discoverVeluxGateway(2500);
console.log('DISCOVERED:', JSON.stringify(disc.gateway, null, 2));

if (!pin) process.exit(0);

try {
  const res = await pairVeluxGateway(pin);
  console.log('PAIRED_SUCCESS:', JSON.stringify(res, null, 2));
} catch (err) {
  console.error('PAIR_ERROR:', err?.message || err);
  process.exit(1);
}
