export type ReleaseCallOwner = () => void;

let active: ReleaseCallOwner | undefined;

export function acquireCallOwner(): ReleaseCallOwner | undefined {
  if (active) return undefined;

  const release = (): void => {
    if (active === release) active = undefined;
  };
  active = release;
  return release;
}

export function resetCallOwner(): void {
  active = undefined;
}
