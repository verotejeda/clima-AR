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
    const t = (await r.text()).replace(/<(\/?)cap:/g, '<$1');   // etiquetas con o sin prefijo "cap:"
    if (!/<(rss|alert)[\s>]/.test(t)) {
        console.log('DIAGNÓSTICO', url, '|', r.status, r.headers.get('content-type'), '|', t.slice(0, 300).replace(/\s+/g, ' '));
    }
    return t;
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
    let principalOk = false;   // ¿el feed general de alertas trajo avisos?

    for (const feed of FEEDS) {
        try {
            const t = await bajar(feed);
            if (!/<(rss|alert)[\s>]/.test(t)) throw new Error(feed + ' no devolvió XML');
            if (feed === FEEDS[0]) principalOk = /<item[\s>]/.test(t);
            algunFeedOk = true;
            console.log('Feed leído:', feed, '|', t.length, 'caracteres | inicio:', t.slice(0, 250).replace(/\s+/g, ' '));
            if (/<alert[\s>]/.test(t)) textos.push(t);
            for (const m of t.matchAll(/https?:\/\/[^\s"'<>]+\.xml/g)) {
                if (!m[0].includes('rss_')) urls.add(m[0]);
            }
        } catch (e) { console.error('Aviso:', e.message); }
    }
    if (!algunFeedOk) { console.error('No se pudo leer ningún feed del SMN. No se modifica alertas.json.'); process.exit(1); }

    const lista = [...urls].slice(0, 190);   // el SMN admite 200 pedidos cada 10 minutos
    console.log('Archivos CAP encontrados en los feeds:', urls.size);
    let fallos = urls.size - lista.length;
    for (let k = 0; k < lista.length; k += 10) {
        const bajados = await Promise.allSettled(lista.slice(k, k + 10).map(bajar));
        bajados.forEach(r => { if (r.status === 'rejected') console.log('FALLÓ:', r.reason.message, r.reason.cause?.code || ''); });
        bajados.forEach(r => { if (r.status === 'fulfilled' && /<alert[\s>]/.test(r.value)) textos.push(r.value); else fallos++; });
    }
    const completo = principalOk && fallos === 0;
    console.log('Feed general con avisos:', principalOk, '| archivos fallidos:', fallos);

    const todas = textos.flatMap(leerAlerta);
    const reemplazadas = new Set(todas.flatMap(a => a.refs.split(/[\s,]+/)));   // actualizadas o canceladas
    const ahora = Date.now();
    const vistos = new Set();
    const motivos = {};

    const motivo = a => {
        if (a.status !== 'Actual') return 'estado ' + a.status;
        if (a.tipo === 'Cancel') return 'cancelada';
        if (a.poligonos.length === 0) return 'sin polígono';
        if (reemplazadas.has(a.id)) return 'reemplazada';
        if (a.hasta ? Date.parse(a.hasta) <= ahora : ahora - Date.parse(a.desde) >= 36 * 3600 * 1000) return 'vencida';
        if (vistos.has(a.id + a.evento)) return 'repetida';
        vistos.add(a.id + a.evento);
        return '';
    };

    const alertas = [];
    todas.forEach(a => {
        const m = motivo(a);
        motivos[m || 'VIGENTE'] = (motivos[m || 'VIGENTE'] || 0) + 1;
        if (!m) { const { id, status, tipo, refs, ...resto } = a; alertas.push(resto); }
    });
    console.log('Alertas leídas:', todas.length, JSON.stringify(motivos));
    todas.slice(0, 5).forEach(a => console.log(' -', a.evento, '| desde', a.desde, '| hasta', a.hasta, '| polígonos', a.poligonos.length));

    fs.writeFileSync('alertas.json', JSON.stringify({ actualizado: new Date().toISOString(), completo, alertas }, null, 1));
    console.log(`Feeds leídos. Archivos CAP revisados: ${textos.length}. Alertas vigentes: ${alertas.length}`);
})();
