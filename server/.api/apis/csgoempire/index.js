import OasImport from 'oas';
import * as APICoreImport from 'api/dist/core/index.js';
import definition from './openapi.json' with { type: 'json' };

const Oas = OasImport?.default ?? OasImport;

// מוצא constructor גם אם הוא מסתתר בתוך default object
function pickCtor(x) {
  if (!x) return null;
  if (typeof x === 'function') return x;

  if (typeof x === 'object') {
    for (const v of Object.values(x)) {
      if (typeof v === 'function') return v;
      if (v && typeof v === 'object') {
        for (const vv of Object.values(v)) {
          if (typeof vv === 'function') return vv;
        }
      }
    }
  }
  return null;
}

const APICoreResolved = pickCtor(APICoreImport) || pickCtor(APICoreImport?.default);

if (!APICoreResolved) {
  throw new Error("Could not resolve APICore constructor from 'api/dist/core/index.js'");
}

class SDK {
  constructor() {
    this.spec = Oas.init(definition);
    this.core = new APICoreResolved(this.spec, 'csgoempire/unknown (api/6.1.3)');
  }

  config(config) {
    this.core.setConfig(config);
  }

  auth(...values) {
    this.core.setAuth(...values);
    return this;
  }

  server(url, variables = {}) {
    this.core.setServer(url, variables);
  }

  metadata() {
    return this.core.fetch('/metadata/socket', 'get');
  }

  getActiveTrades() {
    return this.core.fetch('/trading/user/trades', 'get');
  }

  getActiveAuctions() {
    return this.core.fetch('/trading/user/auctions', 'get');
  }

  settings(body) {
    return this.core.fetch('/trading/user/settings', 'post', body);
  }

  transactionHistory(metadata) {
    return this.core.fetch('/user/transactions', 'get', metadata);
  }

  tipping(body) {
    return this.core.fetch('/user/tip', 'post', body);
  }
}

const createSDK = (() => new SDK())();
export default createSDK;
