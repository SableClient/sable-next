export const voiceChat = $state({ open: false });

export const voiceJoin = $state<{ roomId: string | null }>({ roomId: null });
