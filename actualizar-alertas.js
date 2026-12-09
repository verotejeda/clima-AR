// Descarga las alertas oficiales (formato CAP) del Servicio Meteorológico Nacional
// y las guarda en alertas.json. Lo ejecuta GitHub automáticamente (ver alertas.yml).
const fs = require('fs');
const FEEDS = [
    'https://ssl.smn.gob.ar/CAP/AR.php',
    'https://ssl.smn.gob.ar/feeds/CAP/avisocortoplazo/rss_acpCAP.xml'
];

async function bajar(url) {
    const r = await fetch(url, { headers: { 'User-Agent': 'clima-app-alertas' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    return r.text();
}

function decodificar(t) {
    return t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function tag(xml, nombre) {
    const m = xml.match(new RegExp(`<${nombre}(?:\\s[^>]*)?>([\\s\\S]*?)</${nombre}>`));
    return m ? decodificar(m[1].trim()) : '';
}

function leerAlerta(xml) {
    const base = { id: tag(xml, 'identifier'), status: tag(xml, 'status'), tipo: tag(xml, 'msgType'), refs: tag(xml, 'references') };
    return [...xml.matchAll(/<info(?:\s[^>]*)?>([\s\S]*?)<\/info>/g)].map(m => {
        const info = m[1];
        const poligonos = [...info.matchAll(/<polygon(?:\s[^>]*)?>([\s\S]*?)<\/polygon>/g)].map(p =>
            p[1].trim().split(/\s+/).map(par => par.split(',').map(Number)).filter(par => par.length === 2 && !par.some(isNaN)));
        return {
            ...base,
            evento: tag(info, 'event'), severidad: tag(info, 'severity'), urgencia: tag(info, 'urgency'),
            titulo: tag(info, 'headline'), descripcion: tag(info, 'description'), instruccion: tag(info, 'instruction'),
            desde: tag(info, 'onset') || tag(info, 'effective') || tag(xml, 'sent'), hasta: tag(info, 'expires'),
            poligonos: poligonos.filter(p => p.length >= 3)
        };
    });
}

(async () => {
    const textos = [];
    const urls = new Set();
    let algunFeedOk = false;

    for (const feed of FEEDS) {
        try {
            const t = await bajar(feed);
            algunFeedOk = true;
            if (/<alert[\s>]/.test(t)) textos.push(t);
            for (const m of t.matchAll(/https?:\/\/[^\s"'<>]+\.xml/g)) {
                if (!m[0].includes('rss_')) urls.add(m[0]);
            }
        } catch (e) { console.error('Aviso:', e.message); }
    }
    if (!algunFeedOk) { console.error('No se pudo leer ningún feed del SMN. No se modifica alertas.json.'); process.exit(1); }

    const lista = [...urls].sort().reverse().slice(0, 80);   // los más nuevos primero
    const bajados = await Promise.allSettled(lista.map(bajar));
    bajados.forEach(r => { if (r.status === 'fulfilled') textos.push(r.value); });

    let alertas = textos.flatMap(leerAlerta);
    const reemplazadas = new Set(alertas.flatMap(a => a.refs.split(/[\s,]+/)));   // actualizadas o canceladas
    const ahora = Date.now();
    const vistos = new Set();

    alertas = alertas.filter(a =>
        a.status === 'Actual' && a.tipo !== 'Cancel' && a.poligonos.length > 0 &&
        !reemplazadas.has(a.id) &&
        (a.hasta ? Date.parse(a.hasta) > ahora : ahora - Date.parse(a.desde) < 36 * 3600 * 1000) &&
        !vistos.has(a.id + a.evento) && vistos.add(a.id + a.evento)
    ).map(({ id, status, tipo, refs, ...resto }) => resto);

    fs.writeFileSync('alertas.json', JSON.stringify({ actualizado: new Date().toISOString(), alertas }, null, 1));
    console.log(`Feeds leídos. Archivos CAP revisados: ${textos.length}. Alertas vigentes: ${alertas.length}`);
})();
