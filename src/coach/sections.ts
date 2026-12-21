// Which manual section explains each kind of advisory. Ids are the section ids of the
// knowledge file; if the file does not have one, the link simply does not appear.

export const RULE_SECTION: Record<string, string> = {
  hold: 'hold',
  'transfer-gender': 'transferencias',
  'transfer-language': 'transferencias',
  'long-call': 'transferencias',
  'no-interpret': 'proveedor',
  'side-conversation': 'laterales',
  shadowing: 'shadowing',
  'dial-out': 'dialout',
  'spell-name': 'ayuda',
  'spell-med': 'ayuda',
  'long-speech': 'ayuda',
  overlap: 'ayuda',
  audio: 'audio',
  closing: 'cierre',
  'addressed-to-interpreter': 'proveedor',
};
