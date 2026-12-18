import { enableCompileCache } from 'node:module';

// Activate the cache before loading the mapper and its dependencies.
enableCompileCache();
await import('./server.js');
