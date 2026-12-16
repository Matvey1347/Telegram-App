// Expense category selection: the first id stays the primary categoryId, the
// rest become extraCategoryIds (equal split is done in ledger-actions).
export const selectedCategoryIds=f=>[f.categoryId,...(f.extraCategoryIds||[])].filter(Boolean).filter((x,i,a)=>a.indexOf(x)===i);
export function applyCategorySelection(f,ids,categories){
 const unique=ids.filter((x,i)=>x&&ids.indexOf(x)===i);
 const categoryId=unique[0]||'';
 return {...f,categoryId,extraCategoryIds:unique.slice(1),necessity:categoryId===f.categoryId?f.necessity:(categories.find(c=>c.id===categoryId)?.necessity||f.necessity||'optional')};
}
export function categorySelectionValid(f,available){
 const ids=selectedCategoryIds(f);
 return ids.length>0&&ids.every(id=>available.some(c=>c.id===id));
}
