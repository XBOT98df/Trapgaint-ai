export type Release = {
  tag: string;
  title: string;
  published: string;
  notes: string;
  prerelease: boolean;
  files: string[];
};

export const releaseDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: "UTC",
});

export const installers: Record<string, string> = {
  "trapgaint-desktop-mac-arm64.dmg": "macOS · Apple silicon",
  "trapgaint-desktop-win-x64.exe": "Windows · x64",
  "trapgaint-android-arm64.apk": "Android APK · ARM64",
  "trapgaint-desktop-mac-arm64.zip": "macOS · ZIP",
};

export function currentRelease(releases: Release[], file?: string) {
  return releases.find((release) => !release.prerelease && (!file || release.files.includes(file)));
}

export function releaseLink(tag: string) {
  return `/changelog#${encodeURIComponent(tag)}`;
}

export function installerLink(file: string, tag = "latest") {
  return `/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;
}
