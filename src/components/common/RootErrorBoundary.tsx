import { useLanguageStore } from '../../store/useLanguageStore';
import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
} from 'react-native';

interface RootErrorBoundaryProps {
  children: React.ReactNode;
}

interface RootErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
}

/**
 * Root React ErrorBoundary so any render/lifecycle exception displays
 * a readable diagnostic screen instead of silently terminating on launch.
 */
export class RootErrorBoundary extends React.Component<
  RootErrorBoundaryProps,
  RootErrorBoundaryState
> {
  constructor(props: RootErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
    };
  }

  static getDerivedStateFromError(error: Error): RootErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: (__DEV__ && (error?.message || String(error))) || useLanguageStore.getState().t('startupUnknown'),
      errorStack: __DEV__ ? error?.stack || '' : '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[RootErrorBoundary] Uncaught render error:', error, info?.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '', errorStack: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { t } = useLanguageStore.getState();
    return (
      <View style={styles.container}>
        <View style={styles.card}>
          <Text style={styles.kicker}>Quota Pay</Text>
          <Text style={styles.title}>{t('startupTitle')}</Text>
          <Text style={styles.subtitle}>
            {t('startupDesc')}
          </Text>

          <ScrollView style={styles.logBox} contentContainerStyle={styles.logContent}>
            <Text style={styles.logText} selectable>
              {this.state.errorMessage}
              {this.state.errorStack ? `\n\n${this.state.errorStack}` : ''}
            </Text>
          </ScrollView>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={this.handleReset}
            style={styles.retryBtn}
          >
            <Text style={styles.retryText}>{t('startupRetry')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#140C08',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    paddingTop: Platform.OS === 'ios' ? 54 : 32,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#211612',
    borderColor: '#4D352B',
    borderWidth: 1,
    borderRadius: 20,
    padding: 20,
  },
  kicker: {
    color: '#FF6B2C',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
  },
  subtitle: {
    color: '#B8ABA5',
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  logBox: {
    maxHeight: 220,
    backgroundColor: '#140C08',
    borderColor: '#4D352B',
    borderWidth: 1,
    borderRadius: 12,
    marginBottom: 16,
  },
  logContent: {
    padding: 12,
  },
  logText: {
    color: '#F2E7E1',
    fontSize: 11.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  retryBtn: {
    backgroundColor: '#FF5A1F',
    minHeight: 46,
    borderRadius: 9999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
