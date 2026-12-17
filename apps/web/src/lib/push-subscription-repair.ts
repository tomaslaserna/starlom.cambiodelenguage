type RepairableSubscription = {
  endpoint: string;
  toJSON: () => PushSubscriptionJSON;
};

type RepairInput<T extends RepairableSubscription> = {
  permission: NotificationPermission;
  autoRepairAllowed?: boolean;
  publicKey: string;
  registeredEndpoints: string[];
  current: T | null;
  subscribe: (publicKey: string) => Promise<T>;
  save: (subscription: T) => Promise<void>;
};

export async function repairPushSubscription<T extends RepairableSubscription>(input: RepairInput<T>) {
  if (input.autoRepairAllowed === false || input.permission !== "granted" || !input.publicKey) {
    return { subscription: input.current, repaired: false };
  }
  if (!input.current && input.registeredEndpoints.length === 0) {
    return { subscription: null, repaired: false };
  }

  const subscription = input.current ?? await input.subscribe(input.publicKey);
  if (input.registeredEndpoints.includes(subscription.endpoint)) {
    return { subscription, repaired: false };
  }

  await input.save(subscription);
  return { subscription, repaired: true };
}
