import { createRng } from './rng.ts'

const NAMES = (
  'VEGA ALTAIR DENEB RIGEL SIRIUS SPICA MIRA ATRIA MIZAR ALCOR ANTARES CAPELLA POLLUX CASTOR REGULUS ALGOL CANOPUS PROCYON ACHERNAR POLARIS ' +
  'LYRA CYGNUS DRACO ORION LYNX CORVUS CARINA VELA HYDRA PAVO ARA NORMA PICTOR INDUS GRUS FORNAX CETUS CRUX MENSA VOLANS ' +
  'IO EUROPA TITAN RHEA DIONE MIMAS TRITON CALLISTO ARIEL OBERON CHARON PHOBOS DEIMOS TETHYS NEREID PROTEUS HYPERION PHOEBE JANUS CERES ' +
  'QUARK MUON GLUON BOSON PHOTON PROTON LEPTON HADRON MESON TACHYON QUASAR PULSAR MAGNETAR BLAZAR NEBULA NOVA PARSEC REDSHIFT KELVIN PLANCK ' +
  'ECHO DRIFT PHASE ORBIT APOGEE ZENITH NADIR ECLIPSE CORONA UMBRA AZIMUTH PERIGEE TRANSIT FLARE VOID SIGNAL PROBE BEACON RELAY SONAR'
).split(' ')

/** What it is called once it has been sighted. Titles of two characters, as tea bowls have them, were rejected: a screen full of them read as Chinese. Never repeats inside a world. */
export function nameFor(seed: number, taken: ReadonlySet<string>): string {
  const free = NAMES.filter((n) => !taken.has(n))
  const from = free.length ? free : NAMES
  return from[Math.floor(createRng(seed)() * from.length)]!
}

export const NAME_COUNT = new Set(NAMES).size
