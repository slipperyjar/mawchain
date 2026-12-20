/** Field kinds of the protobuf schema table (src/generated/schema.ts). */
export type FieldKind =
  'string' | 'bool' | 'bytes' | 'int32' | 'uint32' | 'int64' | 'uint64' | 'enum' | 'message';

export interface FieldSpec {
  /** protobuf field name (snake_case): the amino JSON key */
  name: string;
  /** JSON name (camelCase): the ts-proto property */
  json: string;
  kind: FieldKind;
  repeated?: true;
  /** full protobuf name of a message or enum field */
  type?: string;
  /** (amino.dont_omitempty): emitted even when it holds the default value */
  keep?: true;
  /** (amino.field_name) */
  aminoName?: string;
  /** (amino.encoding) */
  encoding?: string;
  /** (cosmos_proto.scalar): cosmos.Int, cosmos.AddressString, … */
  scalar?: string;
}

export type MessageFields = readonly FieldSpec[];

export interface MsgSpec {
  /** full protobuf name, e.g. degen.launchpad.v1.MsgBuy */
  type: string;
  /** module of the package: token, amm, launchpad, names, nftlaunch, nftmarket */
  module: string;
  /** (amino.name) for legacy amino JSON signing (Keplr, Leap, Ledger) */
  aminoName: string;
  /** protobuf name of the signer field (cosmos.msg.v1.signer) */
  signer: string;
}
