import { setup, assign } from 'xstate';

export const orderMachine = setup({
  types: {
    context: {} as { paymentAttempts: number },
    events: {} as
      | { type: 'SUBMIT' }
      | { type: 'PAYMENT_OK' }
      | { type: 'PAYMENT_FAILED' }
      | { type: 'RETRY_PAYMENT' }
      | { type: 'CANCEL' }
      | { type: 'SHIP' }
      | { type: 'DELIVERED' }
      | { type: 'LOST_IN_TRANSIT' }
      | { type: 'RESHIP' },
  },
  guards: {
    canRetryPayment: ({ context }) => context.paymentAttempts < 3,
  },
  actions: {
    countAttempt: assign({ paymentAttempts: ({ context }) => context.paymentAttempts + 1 }),
  },
}).createMachine({
  id: 'order',
  initial: 'draft',
  context: { paymentAttempts: 0 },
  states: {
    draft: { on: { SUBMIT: 'awaitingPayment', CANCEL: 'cancelled' } },
    awaitingPayment: {
      entry: 'countAttempt',
      on: {
        PAYMENT_OK: 'paid',
        PAYMENT_FAILED: 'paymentFailed',
        CANCEL: 'cancelled',
      },
    },
    paymentFailed: {
      on: {
        RETRY_PAYMENT: { target: 'awaitingPayment', guard: 'canRetryPayment' },
        CANCEL: 'cancelled',
      },
    },
    paid: { on: { SHIP: 'fulfillment' } },
    fulfillment: {
      initial: 'inTransit',
      states: {
        inTransit: { on: { DELIVERED: 'delivered', LOST_IN_TRANSIT: 'lost' } },
        lost: { on: { RESHIP: 'inTransit' } },
        delivered: { type: 'final' },
      },
      onDone: 'delivered',
    },
    delivered: { type: 'final' },
    cancelled: { type: 'final' },
  },
});
