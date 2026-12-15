import { registerRootComponent } from 'expo';
import App from './src/App';
import { RootErrorBoundary } from './src/components/common/RootErrorBoundary';

// Strip verbose console output in production builds to prevent DevTools memory retention
if (process.env.NODE_ENV === 'production') {
  const noop = () => {};
  console.log = noop;
  console.debug = noop;
  console.info = noop;
}

// Install global JS error handler so unhandled startup/async exceptions are logged
// cleanly instead of silently terminating before diagnostics are captured.
const errorUtils = globalThis && globalThis.ErrorUtils;
if (errorUtils && typeof errorUtils.setGlobalHandler === 'function') {
  const previousHandler =
    typeof errorUtils.getGlobalHandler === 'function'
      ? errorUtils.getGlobalHandler()
      : undefined;
  errorUtils.setGlobalHandler((error, isFatal) => {
    console.error('[GlobalErrorHandler]', { isFatal, error });
    if (previousHandler && !isFatal) {
      previousHandler(error, isFatal);
    }
  });
}

function RootApp() {
  return (
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  );
}

// registerRootComponent calls AppRegistry.registerComponent('main', () => RootApp);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately.
registerRootComponent(RootApp);
