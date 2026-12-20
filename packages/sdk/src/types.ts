/** Shared SDK types without runtime cost. */

/** A message ready for a tx body: type URL + generated protobuf value (CosmJS-compatible). */
export interface EncodeObject {
  readonly typeUrl: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- CosmJS EncodeObject compatibility
  readonly value: any;
}

export interface Coin {
  denom: string;
  amount: string;
}

export interface StdFee {
  amount: Coin[];
  gas: string;
}
