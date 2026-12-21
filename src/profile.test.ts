import { describe, expect, it } from 'vitest';
import { personalize } from './profile.ts';

const me = { name: 'Ana Pérez', id: '40213' };

describe('personalize', () => {
  it('fills name and ID in the English introduction', () => {
    const t = 'Hello. My name is [Name]. My interpreter ID is [ID #] and I will be your Spanish interpreter.';
    expect(personalize(t, me)).toBe('Hello. My name is Ana Pérez. My interpreter ID is 40213 and I will be your Spanish interpreter.');
  });
  it('fills the Spanish introduction and the library blanks', () => {
    expect(personalize('Hola, mi nombre es [nombre] y seré su intérprete', me)).toBe('Hola, mi nombre es Ana Pérez y seré su intérprete');
    expect(personalize('My name is ___. My interpreter ID is ___.', me)).toBe('My name is Ana Pérez. My interpreter ID is 40213.');
  });
  it('fills the sign-off ID', () => {
    expect(personalize('Interpreter [ID #] will sign off.', me)).toBe('Interpreter 40213 will sign off.');
    expect(personalize('Interpreter ___ will sign off.', me)).toBe('Interpreter 40213 will sign off.');
  });
  it("does not touch other people's blanks", () => {
    const t = '¿estoy hablando con [nombre]? We have [name] on the line. As Dr. [name] from [facility]?';
    expect(personalize(t, me)).toBe(t);
  });
  it('leaves blanks alone when the data is empty', () => {
    const t = 'My name is [Name]. Interpreter [ID #] will sign off.';
    expect(personalize(t, { name: '', id: '' })).toBe(t);
    expect(personalize(t, { name: 'Ana', id: '' })).toBe('My name is Ana. Interpreter [ID #] will sign off.');
  });
  it('works on HTML and escapes the values', () => {
    const html = 'My name is <span class="blank">[Name]</span> . ID <span class="blank">[ID #]</span>';
    expect(personalize(html, { name: 'A<b>', id: '7' }, true)).toBe('My name is <b>A&lt;b&gt;</b> . ID <b>7</b>');
  });
});

import { onProfileChange, setProfile } from './profile.ts';

describe('profile changes', () => {
  it('tells listeners when the name or ID is saved', () => {
    let calls = 0;
    onProfileChange(() => calls++);
    setProfile({ name: 'Ana', id: '1' });
    setProfile({ name: 'Ana P', id: '1' });
    expect(calls).toBe(2);
  });
});
