const n=t=>t==="KWD"?3:2,f=(t,r="AED",s=!1)=>{const a=parseFloat(t);if(isNaN(a))return s?`${r} 0.00`:"0.00";const o=n(r),e=a.toFixed(o);return s?`${r} ${e}`:e};export{f,n as g};
