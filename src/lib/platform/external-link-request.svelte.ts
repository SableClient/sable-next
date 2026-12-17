class ExternalLinkRequest {
  current = $state<string | null>(null);
  claimedHost = $state<string | null>(null);

  ask(url: string, claimedHost: string | null = null): void {
    this.claimedHost = claimedHost;
    this.current = url;
  }
}

export const externalLinkRequest = new ExternalLinkRequest();
