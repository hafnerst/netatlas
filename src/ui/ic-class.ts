/**
 * What the interconnect editor offers by class (data, signal, power): the
 * technology suggestions. Suggestions only: any text may be written.
 */
import { IcClass } from '../model/types';
import { TECHNOLOGY_SUGGESTIONS } from '../model/interconnect';

const DATA = ['GPIB', 'USB', 'RS-232', 'RS-485', 'CAN', 'CANopen', 'EtherCAT', 'PROFIBUS', 'Modbus RTU', 'SPI', 'I²C', 'Camera Link', 'CoaXPress'];
const SIGNAL = ['TTL trigger', 'Analog 0–10 V', '4–20 mA', 'Quadrature encoder', 'Step/Dir', 'Motor phases', 'Thermocouple', 'BNC coax', 'Optical fibre'];
const POWER = ['24 V DC', '12 V DC', '5 V DC', '48 V DC', '230 V AC', '120 V AC', 'PoE'];

/** The technology names offered for an interconnect of a class, in a stable order, without repeats. */
export function technologySuggestions(cls: IcClass): string[] {
  if (cls === 'signal') return SIGNAL.slice();
  if (cls === 'power') return POWER.slice();
  const names = TECHNOLOGY_SUGGESTIONS.map((t) => t.name);
  return names.concat(DATA.filter((x) => names.indexOf(x) < 0));
}
