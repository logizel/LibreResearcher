/**
 * The app's name, which is also the name of its profile folder. Development gets its own, so
 * `pnpm dev` never touches a researcher's real settings and keys, or waits for the installed app.
 */
export function appName(packaged: boolean): string {
  return packaged ? 'LibreResearcher' : 'LibreResearcher Dev'
}
