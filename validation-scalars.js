// Dependency-free scalar/date primitives shared by validation and the regional
// criteria engines. Keeping these in a leaf module lets input-validation.js own
// region-aware rules without creating an ESM cycle (regions → scalars ← validation).

export function scalarText(value){
  if(typeof value==='string') return value;
  if(typeof value==='number'||typeof value==='boolean') return String(value);
  return '';
}

export function parseNumber(value){
  if(typeof value==='number') return Number.isFinite(value)?value:null;
  if(typeof value!=='string') return null;
  const text=value.trim();
  if(!text || !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const number=Number(text.replace(',','.'));
  return Number.isFinite(number)?number:null;
}

export function isValidDate(value){
  if(typeof value!=='string') return false;
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if(!match) return false;
  const year=Number(match[1]), month=Number(match[2]), day=Number(match[3]);
  if(year<1900 || month<1 || month>12 || day<1) return false;
  return day<=new Date(Date.UTC(year,month,0)).getUTCDate();
}
