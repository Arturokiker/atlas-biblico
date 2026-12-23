export default {
  name: 'atlas-biblico',
  main: 'src/worker.js',
  compatibilityDate: '2026-12-22',
  assets: {
    directory: './dist',
    binding: 'ASSETS',
    notFoundHandling: 'single-page-application',
    runWorkerFirst: ['/api/*', '/maps/*']
  },
  ai: {
    binding: 'AI'
  },
  observability: {
    enabled: true,
    headSamplingRate: 1,
    logs: {
      enabled: true,
      headSamplingRate: 1,
      invocationLogs: true
    },
    traces: {
      enabled: true,
      headSamplingRate: 1
    }
  }
};
