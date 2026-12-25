import * as about from './messages/about'
import * as defaults from './messages/defaults'
import * as library from './messages/library'
import * as naming from './messages/naming'
import * as network from './messages/network'
import * as presets from './messages/presets'
import * as providers from './messages/providers'
import * as services from './messages/services'
import * as shell from './messages/shell'

export const zh = {
  ...shell.zh,
  providers: providers.zh,
  services: services.zh,
  network: network.zh,
  library: library.zh,
  defaults: defaults.zh,
  naming: naming.zh,
  presets: presets.zh,
  about: about.zh
}

export const en: typeof zh = {
  ...shell.en,
  providers: providers.en,
  services: services.en,
  network: network.en,
  library: library.en,
  defaults: defaults.en,
  naming: naming.en,
  presets: presets.en,
  about: about.en
}

export const ja: typeof zh = {
  ...shell.ja,
  providers: providers.ja,
  services: services.ja,
  network: network.ja,
  library: library.ja,
  defaults: defaults.ja,
  naming: naming.ja,
  presets: presets.ja,
  about: about.ja
}
