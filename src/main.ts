import { startLab } from './lab';
import { bootDone, bootFailed } from './ui/boot';

startLab().then(bootDone).catch((err) => {
  console.error('Tendon Lab boot error:', err);
  bootFailed();
});
