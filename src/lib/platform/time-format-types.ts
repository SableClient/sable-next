/** What a native shell could read; `locale` is the regional format the rest is derived from. */
export interface NativeTimeFormat {
  locale?: string | null;
  hour12?: boolean | null;
  /** 0 is Sunday. */
  firstDay?: number | null;
}
