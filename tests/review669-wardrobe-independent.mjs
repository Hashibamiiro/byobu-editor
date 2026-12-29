import test from 'node:test';
import assert from 'node:assert/strict';
import { wornMappingsMatch } from '../src/core/appearance.ts';
test('initial chat must retain the wear mapping it showed, independent of script context', () => {
 const script = outfits => ({cast:{a:{outfits}}});
 const shown = script({Dress:'red',Coat:'green'});
 const changed = script({Dress:'green',Coat:'red'});
 assert.equal(wornMappingsMatch(shown,changed,{'byobu-wear:a':'=Dress'}),false);
 assert.equal(wornMappingsMatch(shown,shown,{'byobu-wear:a':'=Dress'}),true);
 assert.equal(wornMappingsMatch(shown,changed,{'byobu-wear:a':'='}),true);
 assert.equal(wornMappingsMatch(shown,changed,{time:'day'}),true);
 assert.equal(wornMappingsMatch(shown,shown,{'byobu-wear:a':'=unknown'}),true);
 assert.equal(wornMappingsMatch(shown,script({Coat:'green'}),{'byobu-wear:a':'=Dress'}),false);
});
