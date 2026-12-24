// Loaded first by helpers.mjs, before the server module reads its limits: tests create many units from one IP.
process.env.INVITE_RATE_MAX = process.env.INVITE_RATE_MAX || '100000';
process.env.ADMIN_RATE_MAX = process.env.ADMIN_RATE_MAX || '100000'; // each new unit is created after a founder login
process.env.AUTH_RATE_MAX = process.env.AUTH_RATE_MAX || '100000';   // and logs in its owner and staff
