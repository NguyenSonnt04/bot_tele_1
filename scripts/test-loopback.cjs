const net = require('node:net');
const original = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
 const arg = Array.isArray(args[0]) ? args[0][0] : args[0];
 const host = typeof arg === 'object' ? arg.host : args[1];
 if (typeof host === 'string' && !['127.0.0.1','::1','localhost'].includes(host)) throw new Error('External network disabled in fixtures');
 return original.apply(this,args);
}
