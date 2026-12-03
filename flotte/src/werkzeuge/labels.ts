// The status labels of a ticket (mission/references/forge.md, "Statuslabels"); `klonen` creates them in a clone.

export type StatusLabel = 'status/in-arbeit' | 'status/blockiert' | 'status/haengt';

/** names, colours and descriptions as in mission/references/forge.md, "Statuslabels" */
export const LABELS: Record<StatusLabel, { farbe: string; text: string }> = {
  'status/in-arbeit': { farbe: '00f0ff', text: 'Zustand für KIBO: ein Lauf hat das Ticket angefasst und ist noch nicht fertig. Steuert nichts.' },
  'status/blockiert': { farbe: 'ff3b5c', text: 'Zustand für KIBO: das Ticket wartet auf ein anderes Ticket. Steuert nichts.' },
  'status/haengt': { farbe: 'fcee0a', text: 'Zustand für KIBO: ein Lauf hat das Ticket aufgegeben, ohne einen Menschen geht es nicht weiter. Steuert nichts.' },
};
