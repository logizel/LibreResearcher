import type { SettingHelp } from '@libre/contracts'

/** Where to get a key, or what a setting is for. The link opens in the researcher's browser. */
export function HelpNote({ help }: { help: SettingHelp }) {
  return (
    <p className="app-muted">
      {help.text}{' '}
      {help.url && (
        <a href={help.url} target="_blank" rel="noreferrer">
          {new URL(help.url).hostname}
        </a>
      )}
    </p>
  )
}
