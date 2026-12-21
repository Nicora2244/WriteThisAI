// The call route: a map you follow while the call goes on. Each node says what to do and say
// now, and which nodes can come next. This file is only the structure; the words (scripts, Notes
// lines, step lists) come from the knowledge file by id, so nothing confidential lives here.

import type { Action } from '../coach/types.ts';

export interface FlowSection {
  title: string;
  actions: Action[];
}

export interface FlowLink {
  to: string;
  label: string;
  hint?: string;
}

export interface FlowNode {
  id: string;
  title: string;
  lead?: string;
  sections?: FlowSection[];
  /** What can happen next. The "back to the call" button is always available on its own. */
  next: FlowLink[];
}

export const ROOT = 'intro';
export const HUB = 'hub';

const both = (id: string, title: string, lead: string, provider: [string, string], patient: [string, string]): FlowNode => ({
  id,
  title,
  lead,
  sections: [
    {
      title: 'Le pides al proveedor',
      actions: [
        { type: 'script', id: provider[0], label: '1 · Primero, al paciente (ES)' },
        { type: 'script', id: provider[1], label: '2 · Luego, al proveedor (EN)' },
      ],
    },
    {
      title: 'Le pides al paciente',
      actions: [
        { type: 'script', id: patient[0], label: '1 · Primero, al proveedor (EN)' },
        { type: 'script', id: patient[1], label: '2 · Luego, al paciente (ES)' },
      ],
    },
  ],
  next: [],
});

export const NODES: FlowNode[] = [
  {
    id: 'intro',
    title: 'Empieza la llamada',
    lead: 'Presentación antes de interpretar.',
    sections: [
      {
        title: 'Con el proveedor',
        actions: [
          { type: 'script', id: 'intro-provider', label: 'Presentación' },
          { type: 'script', id: 'intro-ask-present', label: '¿Está el paciente presente?' },
          { type: 'script', id: 'intro-recommended', label: 'Turnos y frases cortas' },
        ],
      },
      { title: 'Con el paciente', actions: [{ type: 'script', id: 'intro-patient', label: 'Presentación' }] },
    ],
    next: [
      { to: 'hub', label: 'Ya empezó la conversación', hint: 'Interpretando' },
      { to: 'dialout', label: 'Piden llamar a alguien', hint: 'Dial-out' },
    ],
  },
  {
    id: 'hub',
    title: 'Interpretando',
    lead: '¿Qué está pasando ahora?',
    next: [
      { to: 'help', label: 'Necesito ayuda', hint: 'Repetir, aclarar, deletrear, frases cortas' },
      { to: 'hold', label: 'El proveedor se va', hint: 'Hold' },
      { to: 'dialout', label: 'Piden llamar a alguien', hint: 'Dial-out' },
      { to: 'lateral', label: 'Hablan entre ellos', hint: 'Conversación lateral' },
      { to: 'shadowing', label: 'Se entienden sin mí', hint: 'Shadowing' },
      { to: 'audio', label: 'Falla el audio' },
      { to: 'proveedor', label: 'Me dicen que no interprete' },
      { to: 'direct', label: 'Me hablan a mí' },
      { to: 'transfer', label: 'Hay que transferir' },
      { to: 'close', label: 'Terminó la llamada', hint: 'Cierre' },
    ],
  },
  {
    id: 'help',
    title: 'Necesito ayuda',
    lead: 'Elige qué necesitas pedir.',
    next: [
      { to: 'help-repeat', label: 'No oí: repetición' },
      { to: 'help-clarify', label: 'No entendí: aclaración' },
      { to: 'help-verify', label: 'Verificar algo' },
      { to: 'help-spell', label: 'Deletreo', hint: 'Apellido o medicamento' },
      { to: 'help-short', label: 'Frases más cortas' },
      { to: 'help-turns', label: 'Hablan encima: turnos' },
      { to: 'help-lookup', label: 'Buscar un término' },
    ],
  },
  both('help-repeat', 'Repetición', 'Pídela con el proceso de siempre.', ['help-repeat-provider-pre', 'help-repeat-provider'], ['help-repeat-patient-pre', 'help-repeat-patient']),
  both('help-clarify', 'Aclaración', 'Pide que expliquen un término.', ['help-clarify-provider-pre', 'help-clarify-provider'], ['help-clarify-patient-pre', 'help-clarify-patient']),
  both('help-verify', 'Verificar', 'Confirma lo que entendiste.', ['help-verify-provider-pre', 'help-verify-provider'], ['help-verify-patient-pre', 'help-verify-patient']),
  {
    ...both('help-spell', 'Deletreo', 'Para apellidos y medicamentos.', ['help-spell-provider-pre', 'help-spell-provider'], ['help-spell-patient-pre', 'help-spell-patient']),
    sections: [
      {
        title: 'Le pides al proveedor',
        actions: [
          { type: 'script', id: 'help-spell-provider-pre', label: '1 · Primero, al paciente (ES)' },
          { type: 'script', id: 'help-spell-provider', label: '2 · Luego, al proveedor (EN)' },
          { type: 'script', id: 'help-spell-surname', label: 'Apellido: deletreo fonético' },
        ],
      },
      {
        title: 'Le pides al paciente',
        actions: [
          { type: 'script', id: 'help-spell-patient-pre', label: '1 · Primero, al proveedor (EN)' },
          { type: 'script', id: 'help-spell-patient', label: '2 · Luego, al paciente (ES)' },
        ],
      },
    ],
  },
  both('help-short', 'Frases más cortas', 'Cuando no puedes retener el mensaje.', ['help-short-provider-pre', 'help-short-provider'], ['help-short-patient-pre', 'help-short-patient']),
  {
    id: 'help-turns',
    title: 'Turnos de habla',
    lead: 'Cuando se interrumpen entre ellos o te interrumpen.',
    sections: [
      { title: 'Al paciente', actions: [{ type: 'script', id: 'help-turns-patient', label: 'Pedir turnos (ES)' }] },
      { title: 'Al proveedor', actions: [{ type: 'script', id: 'help-turns-provider', label: 'Pedir turnos (EN)' }] },
    ],
    next: [],
  },
  {
    id: 'help-lookup',
    title: 'Buscar un término',
    lead: 'Avisa a las dos partes que necesitas un momento.',
    sections: [
      {
        title: 'Avisa a las dos partes',
        actions: [
          { type: 'script', id: 'help-lookup-patient', label: 'Al paciente (ES)' },
          { type: 'script', id: 'help-lookup-provider', label: 'Al proveedor (EN)' },
        ],
      },
    ],
    next: [],
  },
  {
    id: 'hold',
    title: 'Hold',
    lead: 'El proveedor pide esperar o se aleja del teléfono.',
    sections: [
      {
        title: 'Dile esto',
        actions: [
          { type: 'script', id: 'hold-provider', label: 'Al proveedor (EN)' },
          { type: 'script', id: 'hold-patient', label: 'Al paciente (ES)' },
        ],
      },
    ],
    next: [{ to: 'hold-end', label: 'Pasaron los 10 minutos y nadie vuelve' }],
  },
  {
    id: 'hold-end',
    title: 'Se acabó la espera',
    lead: 'Nadie volvió en el tiempo del hold.',
    sections: [{ title: 'Dile al paciente', actions: [{ type: 'script', id: 'hold-end-patient', label: 'Despedida del hold (ES)' }] }],
    next: [{ to: 'close', label: 'Cerrar la llamada' }],
  },
  {
    id: 'dialout',
    title: 'Dial-out',
    lead: 'Pregunta esto al proveedor antes de marcar.',
    sections: [
      {
        title: 'Antes de marcar',
        actions: [
          { type: 'script', id: 'dialout-intro-q', label: '¿Presento o marcamos?' },
          { type: 'script', id: 'dialout-name', label: 'Nombre (y apellido fonético)' },
          { type: 'script', id: 'dialout-phone', label: 'Verificar el teléfono' },
          { type: 'script', id: 'dialout-voicemail', label: 'Qué hacer con la contestadora' },
          { type: 'script', id: 'dialout-callback', label: 'Número de callback' },
          { type: 'script', id: 'dialout-introduce', label: 'Cómo presentar al proveedor' },
        ],
      },
      { title: 'Si es otro paciente', actions: [{ type: 'note', id: 'n-second-patient', label: 'Nota: segundo paciente' }] },
    ],
    next: [
      { to: 'dialout-answer', label: 'Contestó una persona' },
      { to: 'dialout-voicemail', label: 'Contestó una máquina' },
      { to: 'dialout-done', label: 'Ya terminé con la llamada al tercero' },
    ],
  },
  {
    id: 'dialout-answer',
    title: 'Contestó una persona',
    lead: 'Verifica quién es antes de presentar.',
    sections: [
      {
        title: 'Con la persona',
        actions: [
          { type: 'script', id: 'dialout-verify', label: '1 · Verificar quién es' },
          { type: 'script', id: 'dialout-intro-es', label: '2 · Presentarte' },
        ],
      },
      {
        title: 'Con el proveedor',
        actions: [
          { type: 'script', id: 'dialout-ready-provider', label: 'Avisar que ya está en línea' },
          { type: 'script', id: 'dialout-other-person', label: 'Si contestó otra persona: pedir un momento' },
        ],
      },
    ],
    next: [{ to: 'dialout-done', label: 'Terminé con esta persona' }],
  },
  {
    id: 'dialout-voicemail',
    title: 'Contestadora',
    lead: 'Mensaje en primera persona.',
    sections: [
      { title: 'Deja el mensaje', actions: [{ type: 'script', id: 'dialout-voicemail-es', label: 'Mensaje (ES)' }] },
      { title: 'Luego, al proveedor', actions: [{ type: 'script', id: 'dialout-no-answer', label: 'Avisar que no contestó (EN)' }] },
    ],
    next: [{ to: 'dialout-done', label: 'Terminé con la contestadora' }],
  },
  {
    id: 'dialout-done',
    title: 'Terminó el dial-out',
    lead: 'Cierra solo la llamada al tercero.',
    sections: [{ title: 'Pregunta al proveedor', actions: [{ type: 'script', id: 'dialout-more', label: '¿Necesita más interpretación?' }] }],
    next: [
      { to: 'dialout', label: 'Otro paciente o otra llamada' },
      { to: 'close', label: 'Dice que eso es todo' },
    ],
  },
  {
    id: 'transfer',
    title: 'Transferir',
    lead: 'Solo en 5 casos. Primero la nota que corresponde.',
    sections: [
      {
        title: '1 · Escribe la nota',
        actions: [
          { type: 'note', id: 'n-transfer-it', label: 'Problema de IT' },
          { type: 'note', id: 'n-transfer-lang', label: 'Idioma equivocado' },
          { type: 'note', id: 'n-transfer-long', label: 'Más de 90 minutos' },
          { type: 'note', id: 'n-transfer-conflict', label: 'Conflicto de interés' },
          { type: 'note', id: 'n-transfer-gender', label: 'Piden otro intérprete' },
        ],
      },
      { title: '2 · Despídete de ambos', actions: [{ type: 'script', id: 'close-patient', label: 'Despedida · paciente (ES)' }] },
    ],
    next: [],
  },
  {
    id: 'lateral',
    title: 'Conversación lateral',
    lead: 'Hablan entre ellos: se interpreta un resumen.',
    sections: [
      {
        title: 'Si es sobre la salud',
        actions: [
          { type: 'script', id: 'side-health-patient', label: 'Aviso al paciente (ES)' },
          { type: 'script', id: 'side-health-provider', label: 'Resumen al proveedor al terminar (EN)' },
        ],
      },
      { title: 'Si no te dejan', actions: [{ type: 'note', id: 'n-side-conversations', label: 'Nota para Martti' }] },
    ],
    next: [],
  },
  {
    id: 'shadowing',
    title: 'Shadowing',
    lead: 'Parece que se entienden sin ti.',
    sections: [
      {
        title: 'Pregunta y anota',
        actions: [
          { type: 'script', id: 'shadow-ask', label: '¿Necesitan interpretación?' },
          { type: 'note', id: 'n-shadowing', label: 'Nota si te piden quedarte' },
        ],
      },
    ],
    next: [{ to: 'close', label: 'Dicen que no necesitan intérprete' }],
  },
  {
    id: 'audio',
    title: 'Falla el audio',
    lead: 'Avisa y propón una solución.',
    sections: [
      {
        title: 'Avisa a las dos partes',
        actions: [
          { type: 'script', id: 'audio-patient', label: 'Al paciente (ES)' },
          { type: 'script', id: 'audio-provider', label: 'Al proveedor (EN)' },
        ],
      },
      { title: 'Si nada funciona', actions: [{ type: 'note', id: 'n-transfer-it', label: 'Nota de IT' }] },
    ],
    next: [{ to: 'transfer', label: 'Hay que transferir' }],
  },
  {
    id: 'proveedor',
    title: 'Te piden no interpretar',
    lead: 'Recuérdale con respeto tu obligación.',
    sections: [
      { title: 'Dile esto', actions: [{ type: 'script', id: 'provider-obligation', label: 'Al proveedor (EN)' }] },
      { title: 'Si insiste', actions: [{ type: 'note', id: 'n-tools', label: 'Nota para Martti' }] },
    ],
    next: [],
  },
  {
    id: 'direct',
    title: 'Te hablan a ti',
    lead: 'Imparcialidad: que se hablen entre ellos.',
    sections: [{ title: 'Dile esto', actions: [{ type: 'script', id: 'direct-speech', label: 'Al proveedor (EN)' }] }],
    next: [],
  },
  {
    id: 'close',
    title: 'Cierre',
    lead: 'Te despides de los dos.',
    sections: [
      {
        title: 'Con el proveedor',
        actions: [
          { type: 'script', id: 'close-vri-provider', label: 'Video (VRI)' },
          { type: 'script', id: 'close-opi-provider', label: 'Audio (OPI)' },
        ],
      },
      { title: 'Con el paciente', actions: [{ type: 'script', id: 'close-patient', label: 'Despedida (ES)' }] },
    ],
    next: [],
  },
];

export const NODE_BY_ID = new Map(NODES.map((n) => [n.id, n]));

/** Which node answers each coach advisory (to suggest it). */
export const RULE_NODE: Record<string, string> = {
  hold: 'hold',
  'transfer-gender': 'transfer',
  'transfer-language': 'transfer',
  'long-call': 'transfer',
  'no-interpret': 'proveedor',
  'side-conversation': 'lateral',
  shadowing: 'shadowing',
  'dial-out': 'dialout',
  'spell-name': 'help-spell',
  'spell-med': 'help-spell',
  'long-speech': 'help-short',
  overlap: 'help-turns',
  audio: 'audio',
  closing: 'close',
  'addressed-to-interpreter': 'direct',
};

/** The manual section that covers each node (used as a fallback when the knowledge file lacks its phrases). */
export const NODE_MANUAL: Record<string, string> = {
  intro: 'presentacion',
  help: 'ayuda',
  'help-repeat': 'ayuda',
  'help-clarify': 'ayuda',
  'help-verify': 'ayuda',
  'help-spell': 'ayuda',
  'help-short': 'ayuda',
  'help-turns': 'ayuda',
  'help-lookup': 'ayuda',
  direct: 'ayuda',
  hold: 'hold',
  'hold-end': 'hold',
  dialout: 'dialout',
  'dialout-answer': 'dialout',
  'dialout-voicemail': 'dialout',
  'dialout-done': 'dialout',
  transfer: 'transferencias',
  lateral: 'laterales',
  shadowing: 'shadowing',
  audio: 'audio',
  proveedor: 'proveedor',
  close: 'cierre',
};
