import {expect,it} from 'vitest';
import {directionBullets} from './direction-bullets';

it('splits sentences and semicolons, strips full stops and capitalises',()=>{
 expect(directionBullets('Builds services. Keeps data safe; ships weekly.')).toEqual(['Builds services','Keeps data safe','Ships weekly']);
});
it('splits on ", and" only when both halves are clauses',()=>{
 expect(directionBullets('Owns the roadmap for a product, and talks to users every week.')).toEqual(['Owns the roadmap for a product','Talks to users every week']);
 expect(directionBullets('Dashboards, SQL and reports.')).toEqual(['Dashboards, SQL and reports']);
 expect(directionBullets('Plans, and ships.')).toEqual(['Plans, and ships']);
});
it('caps the bullet count without adding text and keeps abbreviations together',()=>{
 expect(directionBullets('One. Two. Three. Four.',3)).toEqual(['One','Two','Three']);
 expect(directionBullets('Uses tools e.g. Excel and Tableau.')).toEqual(['Uses tools e.g. Excel and Tableau']);
 expect(directionBullets('   ')).toEqual([]);
});
