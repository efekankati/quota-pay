import assert from 'node:assert/strict';
import Module from 'node:module';
import {
  getBcp47Locale,
  toLocaleInitials,
  toLocaleLower,
  toLocaleUpper,
} from '../src/utils/localeText';
import {
  formatAmount,
  formatCurrency,
  formatRawDecimal,
  getCurrencySymbol,
} from '../src/utils/formatCurrency';

// Lightweight Node stubs for React Native / Expo native modules so we can import
// payment services directly without a simulator or Metro bundler.
const origLoad = (Module as any)._load;
(Module as any)._load = function (request: string, parent: any, isMain: boolean) {
  if (request === 'react-native') {
    return {
      Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
      Linking: { openURL: async () => true, canOpenURL: async () => true },
    };
  }
  if (request === 'expo-linking') {
    return { openURL: async () => true, canOpenURL: async () => true };
  }
  if (request === 'expo-clipboard') {
    return { setStringAsync: async () => true };
  }
  if (request === '@stripe/stripe-js') {
    return { loadStripe: async () => null };
  }
  if (request === 'expo-constants') {
    return { default: { expoConfig: { extra: {} } } };
  }
  if (request.includes('/config/env')) {
    return {
      ENV: {
        SATISPAY_SCHEME: 'satispay://',
        SATISPAY_BUSINESS_ID: 'quota-test-biz',
        STRIPE_MERCHANT_IDENTIFIER: 'merchant.me.quotapay',
        STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_mock',
        GOOGLE_PAY_MERCHANT_NAME: 'Quota Pay',
      },
    };
  }
  if (request.includes('/auth/AuthService')) {
    return {
      normalizePaypalUsername: (v: string) => v?.trim().replace(/^@/, '') || null,
      normalizeRevolutTag: (v: string) => v?.trim().replace(/^@/, '') || null,
      normalizeWiseTag: (v: string) => v?.trim().replace(/^@/, '') || null,
    };
  }
  if (request.includes('/store/usePaymentStore')) {
    return {
      usePaymentStore: {
        getState: () => ({
          stripeKey: 'pk_test_mock',
          isTestMode: false,
          setIsCheckingSupport: () => {},
          setSupportedMethods: () => {},
        }),
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

async function runTests() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  console.log('\n1. Locale-aware casing tests (src/utils/localeText.ts)');
  check('BCP-47 locale mapping', () => {
    assert.equal(getBcp47Locale('en'), 'en-US');
    assert.equal(getBcp47Locale('it'), 'it-IT');
    assert.equal(getBcp47Locale('tr'), 'tr-TR');
    assert.equal(getBcp47Locale('es'), 'es-ES');
    assert.equal(getBcp47Locale('de'), 'de-DE');
    assert.equal(getBcp47Locale('fr'), 'fr-FR');
    assert.equal(getBcp47Locale(undefined), 'en-US');
  });

  check('English upper/lower never leaks Turkish dotted I or dotless i', () => {
    assert.equal(toLocaleUpper('in progress', 'en'), 'IN PROGRESS');
    assert.equal(toLocaleUpper('itemized bill', 'en'), 'ITEMIZED BILL');
    assert.equal(toLocaleUpper('in progress', 'en').includes('İ'), false);
    assert.equal(toLocaleLower('ITEMIZED BILL', 'en'), 'itemized bill');
    assert.equal(toLocaleLower('ITEMIZED BILL', 'en').includes('ı'), false);
  });

  check('Turkish upper/lower applies Turkish casing rules correctly', () => {
    assert.equal(toLocaleUpper('istanbul', 'tr'), 'İSTANBUL');
    assert.equal(toLocaleLower('İSTANBUL', 'tr'), 'istanbul');
    assert.equal(toLocaleLower('IŞIK', 'tr'), 'ışık');
  });

  check('European locales preserve diacritics and initials', () => {
    assert.equal(toLocaleUpper('città', 'it'), 'CITTÀ');
    assert.equal(toLocaleUpper('niño', 'es'), 'NIÑO');
    assert.equal(toLocaleUpper('über', 'de'), 'ÜBER');
    assert.equal(toLocaleUpper('café', 'fr'), 'CAFÉ');
    assert.equal(toLocaleInitials('ivan rossi', 'en'), 'IR');
    assert.equal(toLocaleInitials('ivan rossi', 'en').includes('İ'), false);
    assert.equal(toLocaleInitials('ilker yilmaz', 'tr'), 'İY');
    assert.equal(toLocaleInitials('', 'en'), 'QU');
  });

  console.log('\n2. Currency display formatting tests (src/utils/formatCurrency.ts)');
  const testCases: Array<[number, string, string, string]> = [
    [80, '80.00', '€80.00', '80.00'],
    [999.99, '999.99', '€999.99', '999.99'],
    [1000, '1,000.00', '€1,000.00', '1000.00'],
    [80000, '80,000.00', '€80,000.00', '80000.00'],
    [1234567.89, '1,234,567.89', '€1,234,567.89', '1234567.89'],
  ];

  for (const [amount, expectedAmt, expectedEur, expectedRaw] of testCases) {
    check(`formatAmount / formatCurrency / formatRawDecimal for ${amount}`, () => {
      assert.equal(formatAmount(amount), expectedAmt);
      assert.equal(formatCurrency(amount, 'EUR'), expectedEur);
      assert.equal(formatRawDecimal(amount), expectedRaw);
      assert.equal(formatRawDecimal(amount).includes(','), false);
    });
  }

  check('Edge cases: negative, zero, -0, NaN, symbols', () => {
    assert.equal(formatCurrency(-1234.5, 'EUR'), '-€1,234.50');
    assert.equal(formatCurrency(0, 'USD'), '$0.00');
    assert.equal(formatCurrency(-0, 'GBP'), '£0.00');
    assert.equal(formatCurrency(Number.NaN, 'EUR'), '€0.00');
    assert.equal(formatCurrency(80000, '$'), '$80,000.00');
    assert.equal(getCurrencySymbol('TRY'), '₺');
  });

  console.log('\n3. Payment provider payload safety tests (NO commas allowed)');
  const { P2PPaymentService, toDecimalUnits, toMinorUnits } = await import(
    '../src/services/payment/P2PPaymentService'
  );
  const { SatispayService } = await import('../src/services/payment/SatispayService');
  const { StripeService } = await import('../src/services/payment/StripeService');

  for (const [amount, , , expectedRaw] of testCases) {
    const expectedCents = String(Math.round(amount * 100));

    check(`PayPal, Revolut, Wise, SEPA EPC, Satispay, Stripe for ${amount}`, () => {
      assert.equal(toDecimalUnits(amount, 'EUR'), expectedRaw);
      assert.equal(toMinorUnits(amount, 'EUR'), expectedCents);

      const paypalUrl = P2PPaymentService.buildPayPalMeUrl('mariorossi', amount, 'EUR');
      assert.ok(paypalUrl, 'PayPal URL must be defined');
      assert.equal(paypalUrl, `https://paypal.me/mariorossi/${expectedRaw}EUR`);
      assert.equal(paypalUrl.includes(','), false, 'PayPal URL must never contain commas');

      const revolutUrl = P2PPaymentService.buildRevolutMeUrl('mariorossi', amount, 'Dinner', 'EUR');
      assert.ok(revolutUrl, 'Revolut URL must be defined');
      assert.ok(revolutUrl.includes(`amount=${expectedCents}&currency=EUR`));
      assert.equal(revolutUrl.includes(','), false, 'Revolut URL must never contain commas');

      const wiseOpen = P2PPaymentService.buildWiseUrl(
        'https://wise.com/pay/business/quotapay',
        amount,
        'Dinner',
        'EUR'
      );
      assert.ok(wiseOpen?.isFullOpenLink);
      assert.ok(wiseOpen!.url.includes(`amount=${expectedRaw}&currency=EUR`));
      assert.equal(wiseOpen!.url.includes(','), false, 'Wise URL must never contain commas');

      const sepaPayload = P2PPaymentService.buildSepaEpcQrPayload({
        beneficiaryName: 'Mario Rossi',
        iban: 'DE09000000000000000001',
        currency: 'EUR',
        amount,
        reference: 'Quota Dinner',
      });
      assert.ok(sepaPayload, 'Valid EUR transfer must produce a QR payload');
      const lines = sepaPayload.split('\n');
      assert.equal(lines[7], `EUR${expectedRaw}`);
      assert.equal(lines[7].includes(','), false, 'SEPA EPC QR amount must never contain commas');

      const satispayLink = SatispayService.buildDeepLink({
        amountInCents: Math.round(amount * 100),
        currency: 'EUR',
        recipientBusinessId: 'quotapay',
        description: 'Dinner',
      });
      assert.ok(satispayLink.includes(`amount=${expectedCents}&`));
      assert.equal(satispayLink.includes(','), false, 'Satispay URI must never contain commas');

      const applePayCfg = StripeService.getApplePayConfig('Quota Dinner', amount);
      assert.equal(applePayCfg.summaryItems[0].amount, expectedRaw);
      assert.equal(
        applePayCfg.summaryItems[0].amount.includes(','),
        false,
        'Stripe Apple Pay amount must never contain commas'
      );
    });
  }

  console.log(`\nAll ${passed} locale, currency & payment-safety assertions passed.`);
}

runTests().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
