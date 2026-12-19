import { startLab } from './lab';

startLab().catch((err) => {
  console.error('Tendon Lab boot error:', err);
});
