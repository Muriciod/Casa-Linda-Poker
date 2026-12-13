import { blinds, chipValues, DistributionError, recommend } from './chip-calculator';
import { bankChangeOptions, bankPot, bankReport } from './chip-bank';

self.onmessage = ({data}) => {
  try {
    if (data.operation === 'bank') {
      const {config, bank, denomination} = data;
      const options = denomination === undefined ? [] : bankChangeOptions(config, bank, denomination);
      const { small, big } = blinds(config);
      const received = chipValues(config)[denomination];
      const pots = options.map(given => ({
        small: small === big ? null : bankPot(config, given, small),
        big: small === big || received > big ? bankPot(config, given, big) : null
      }));
      self.postMessage({report:bankReport(config, bank), options, pots});
    } else {
      self.postMessage({alternatives:recommend(data)});
    }
  } catch (error) {
    self.postMessage({
      code: error instanceof DistributionError ? error.code : 'invalid',
      error: error instanceof Error ? error.message : 'No se pudo calcular el reparto.'
    });
  }
};
