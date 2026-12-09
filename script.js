// =====================================================================
//  APLICACIÓN DEL CLIMA - versión con Open-Meteo (https://open-meteo.com)
//  Ya NO se necesita clave (API key).
//  Open-Meteo combina modelos meteorológicos de ECMWF, NOAA (GFS), DWD (ICON), etc.
// =====================================================================

const URL_GEOCODIFICACION = 'https://geocoding-api.open-meteo.com/v1/search';
const URL_PRONOSTICO = 'https://api.open-meteo.com/v1/forecast';

const botonBusqueda = document.getElementById('botonBusqueda');
const ciudadEntrada = document.getElementById('ciudadEntrada');

// Buscar al hacer clic en el botón
botonBusqueda.addEventListener('click', buscar);

// Buscar también al apretar la tecla Enter
ciudadEntrada.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter') {
        buscar();
    }
});

function buscar() {
    const ciudad = ciudadEntrada.value.trim();
    if (ciudad) {
        obtenerClima(ciudad);
    }
}


// =====================================================================
//  OBTENCIÓN DE DATOS
// =====================================================================

async function obtenerClima(ciudad) {
    const cont = document.getElementById('sugerencias');
    cont.innerHTML = '';
    try {
        mostrarCargando();
        const lugares = await buscarCiudades(ciudad);

        if (lugares.length === 0) {
            document.getElementById('datosClima').innerHTML = '';
            alert('No se encontró la ciudad. Revisá el nombre.');
            return;
        }
        if (lugares.length === 1) {
            await mostrarLugar(lugares[0]);
            return;
        }
        // Varias ciudades con el mismo nombre: dejamos elegir
        document.getElementById('datosClima').innerHTML = '';
        cont.innerHTML = '<p>Hay varias ciudades con ese nombre. Elegí una:</p>';
        lugares.forEach(l => {
            const b = document.createElement('button');
            b.textContent = `${l.name}, ${l.admin1 || 'Argentina'}`;
            b.onclick = () => { cont.innerHTML = ''; mostrarLugar(l); };
            cont.appendChild(b);
        });
    } catch (error) {
        console.error(error);
        alert('No se pudo obtener el clima. Revisá tu conexión a internet e intentá de nuevo.');
    }
}

function mostrarCargando() {
    document.getElementById('datosClima').innerHTML = '<p>⏳ Cargando...</p>';
}

async function mostrarLugar(lugar) {
    try {
        mostrarCargando();
        const [datos, confianza, aire, alertas] = await Promise.all([
            pedirPronostico(lugar), pedirConfianza(lugar), pedirAire(lugar), pedirAlertas()
        ]);
        localStorage.setItem('ultimoLugar', JSON.stringify(lugar));
        mostrarDatosClima(lugar, datos);
        mostrarAlertas(lugar, alertas);
        mostrarTemperaturasDelDia(datos);
        mostrarExtras(datos, aire);
        mostrarPronosticoPorHora(datos);
        dibujarGrafico(datos);
        mostrarPronostico(datos, confianza);
    } catch (error) {
        console.error(error);
        document.getElementById('datosClima').innerHTML = '';
        alert('No se pudo obtener el clima. Revisá tu conexión a internet e intentá de nuevo.');
    }
}

async function buscarCiudades(ciudad) {
    const r = await fetch(`${URL_GEOCODIFICACION}?name=${encodeURIComponent(ciudad)}&count=5&language=es&countryCode=AR&format=json`);
    if (!r.ok) throw new Error('Error al buscar la ciudad');
    return (await r.json()).results || [];
}

// BOTÓN "MI UBICACIÓN"
function usarMiUbicacion() {
    if (!navigator.geolocation) {
        alert('Tu navegador no permite usar la ubicación.');
        return;
    }
    mostrarCargando();
    navigator.geolocation.getCurrentPosition(
        pos => mostrarLugar({
            name: 'Mi ubicación',
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude
        }),
        () => {
            document.getElementById('datosClima').innerHTML = '';
            alert('No pude obtener tu ubicación. Revisá que hayas dado el permiso.');
        }
    );
}

// CONFIABILIDAD: compara 3 modelos (ECMWF, GFS, ICON). Si coinciden, la confianza es alta.
async function pedirConfianza(lugar) {
    try {
        const modelos = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless'];
        const p = new URLSearchParams({
            latitude: lugar.latitude, longitude: lugar.longitude,
            daily: 'temperature_2m_max,precipitation_sum',
            models: modelos.join(','), timezone: 'auto', forecast_days: '7'
        });
        const r = await fetch(`${URL_PRONOSTICO}?${p.toString()}`);
        if (!r.ok) return null;
        const d = (await r.json()).daily;
        return d.time.map((_, i) => {
            const t = modelos.map(m => d[`temperature_2m_max_${m}`]?.[i]).filter(v => v != null);
            const ll = modelos.map(m => d[`precipitation_sum_${m}`]?.[i]).filter(v => v != null);
            if (t.length < 2) return null;
            const dif = Math.max(...t) - Math.min(...t);
            let nivel = dif <= 2 ? 2 : (dif <= 4 ? 1 : 0);
            const conLluvia = ll.filter(v => v >= 1).length;
            if (conLluvia > 0 && conLluvia < ll.length) nivel = Math.max(0, nivel - 1);
            return ['Baja', 'Media', 'Alta'][nivel];
        });
    } catch (e) { return null; }
}

async function pedirAire(lugar) {
    try {
        const r = await fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lugar.latitude}&longitude=${lugar.longitude}&current=us_aqi`);
        if (!r.ok) return null;
        return (await r.json()).current.us_aqi;
    } catch (e) { return null; }
}

function nivelAire(i) {
    if (i <= 50) return 'Buena';
    if (i <= 100) return 'Moderada';
    if (i <= 150) return 'Dañina para personas sensibles';
    return 'Mala';
}

// CONSEJOS + HORA DE ACTUALIZACIÓN + CALIDAD DEL AIRE
function mostrarExtras(datos, aire) {
    const d = datos.daily, a = datos.current;
    const consejos = [];
    if ((d.precipitation_probability_max[0] ?? 0) >= 50) consejos.push('☔ Llevá paraguas');
    if (d.uv_index_max[0] >= 6) consejos.push('🧴 Usá protector solar');
    if (a.wind_gusts_10m >= 50) consejos.push('💨 Ráfagas fuertes, cuidado en la calle');
    if (d.temperature_2m_max[0] >= 33) consejos.push('🥵 Mucho calor: tomá agua');
    if (d.temperature_2m_min[0] <= 3) consejos.push('🧥 Frío intenso: abrigate bien');
    const aireTxt = aire == null ? '' : ` · 🍃 Calidad del aire: ${nivelAire(aire)}`;

    const div = document.createElement('div');
    div.classList.add('extras');
    div.innerHTML =
        (consejos.length ? `<p class="consejos">${consejos.join(' · ')}</p>` : '') +
        `<p class="info-extra">🕒 Actualizado ${a.time.slice(11, 16)}${aireTxt}</p>`;
    document.getElementById('datosClima').appendChild(div);
}

// GRÁFICO DE LAS PRÓXIMAS 24 HORAS (línea = temperatura, barras = prob. de lluvia)
function dibujarGrafico(datos) {
    const h = datos.hourly;
    let ini = h.time.indexOf(datos.current.time.slice(0, 13) + ':00');
    if (ini < 0) ini = 0;
    const W = 720, H = 200, m = 30;
    const temps = h.temperature_2m.slice(ini, ini + 24);
    const lluvia = h.precipitation_probability.slice(ini, ini + 24);
    const min = Math.min(...temps) - 1, max = Math.max(...temps) + 1;
    const x = i => m + i * (W - 2 * m) / (temps.length - 1);
    const y = t => H - m - (t - min) / (max - min) * (H - 2 * m);
    const alto = p => (p || 0) * (H - 2 * m) / 100;

    const barras = lluvia.map((p, i) =>
        `<rect x="${x(i) - 6}" y="${H - m - alto(p)}" width="12" height="${alto(p)}" fill="rgba(80,150,220,0.45)"/>`).join('');
    const puntos = temps.map((t, i) => `${x(i)},${y(t)}`).join(' ');
    const etiquetas = temps.map((t, i) => i % 3 ? '' :
        `<text x="${x(i)}" y="${y(t) - 8}" text-anchor="middle" font-size="12" font-weight="bold">${Math.round(t)}°</text>` +
        `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11">${h.time[ini + i].slice(11, 13)}h</text>`).join('');

    const div = document.createElement('div');
    div.classList.add('grafico');
    div.innerHTML = `<h3>Próximas 24 horas: temperatura (línea) y probabilidad de lluvia (barras)</h3>` +
        `<svg viewBox="0 0 ${W} ${H}" width="100%">${barras}<polyline points="${puntos}" fill="none" stroke="#e53935" stroke-width="3"/>${etiquetas}</svg>`;
    document.getElementById('pronosticoHoras').appendChild(div);
}

async function pedirPronostico(lugar) {
    const parametros = new URLSearchParams({
        latitude: lugar.latitude,
        longitude: lugar.longitude,
        current: [
            'temperature_2m',
            'relative_humidity_2m',
            'apparent_temperature',
            'is_day',
            'weather_code',
            'pressure_msl',
            'wind_speed_10m',
            'wind_direction_10m',
            'wind_gusts_10m'
        ].join(','),
        hourly: [
            'temperature_2m',
            'weather_code',
            'precipitation_probability',
            'is_day'
        ].join(','),
        daily: [
            'weather_code',
            'temperature_2m_max',
            'temperature_2m_min',
            'precipitation_probability_max',
            'precipitation_sum',
            'uv_index_max',
            'sunrise',
            'sunset'
        ].join(','),
        timezone: 'auto',          // usa la hora local del lugar (Argentina)
        wind_speed_unit: 'kmh',
        forecast_days: '7'
    });

    const respuesta = await fetch(`${URL_PRONOSTICO}?${parametros.toString()}`);
    if (!respuesta.ok) {
        throw new Error('Error al pedir el pronóstico');
    }

    return await respuesta.json();
}


// =====================================================================
//  TRADUCCIÓN DE CÓDIGOS DEL CLIMA (estándar internacional WMO)
//  Formato: código: [descripción, ícono de día, ícono de noche,
//                    fondo de día, fondo de noche]
// =====================================================================

const TABLA_CLIMA = {
    0:  ['Despejado',               '☀️', '🌙', 'despejado_dia.jpg', 'despejado_noche.jpg'],
    1:  ['Mayormente despejado',    '🌤️', '🌙', 'despejado_dia.jpg', 'despejado_noche.jpg'],
    2:  ['Parcialmente nublado',    '⛅', '☁️', 'parcialmente_nublado.jpg', 'parcialmente_nublado.jpg'],
    3:  ['Nublado',                 '☁️', '☁️', 'nublado.jpg', 'nublado.jpg'],
    45: ['Niebla',                  '🌫️', '🌫️', 'niebla.jpg', 'niebla.jpg'],
    48: ['Niebla con escarcha',     '🌫️', '🌫️', 'niebla.jpg', 'niebla.jpg'],
    51: ['Llovizna leve',           '🌦️', '🌧️', 'llovizna.jpg', 'llovizna.jpg'],
    53: ['Llovizna moderada',       '🌦️', '🌧️', 'llovizna.jpg', 'llovizna.jpg'],
    55: ['Llovizna intensa',        '🌧️', '🌧️', 'llovizna.jpg', 'llovizna.jpg'],
    56: ['Llovizna helada leve',    '🌧️', '🌧️', 'llovizna.jpg', 'llovizna.jpg'],
    57: ['Llovizna helada intensa', '🌧️', '🌧️', 'llovizna.jpg', 'llovizna.jpg'],
    61: ['Lluvia leve',             '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    63: ['Lluvia moderada',         '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    65: ['Lluvia intensa',          '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    66: ['Lluvia helada leve',      '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    67: ['Lluvia helada intensa',   '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    71: ['Nevada leve',             '🌨️', '🌨️', 'nieve.jpg', 'nieve.jpg'],
    73: ['Nevada moderada',         '🌨️', '🌨️', 'nieve.jpg', 'nieve.jpg'],
    75: ['Nevada intensa',          '❄️', '❄️', 'nieve.jpg', 'nieve.jpg'],
    77: ['Granos de nieve',         '🌨️', '🌨️', 'nieve.jpg', 'nieve.jpg'],
    80: ['Chubascos leves',         '🌦️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    81: ['Chubascos moderados',     '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    82: ['Chubascos violentos',     '🌧️', '🌧️', 'lluvia.jpg', 'lluvia.jpg'],
    85: ['Chubascos de nieve',      '🌨️', '🌨️', 'nieve.jpg', 'nieve.jpg'],
    86: ['Chubascos de nieve intensos', '❄️', '❄️', 'nieve.jpg', 'nieve.jpg'],
    95: ['Tormenta eléctrica',      '⛈️', '⛈️', 'tormenta.jpg', 'tormenta.jpg'],
    96: ['Tormenta con granizo',    '⛈️', '⛈️', 'tormenta.jpg', 'tormenta.jpg'],
    99: ['Tormenta con granizo fuerte', '⛈️', '⛈️', 'tormenta.jpg', 'tormenta.jpg']
};

function infoClima(codigo, esDia) {
    const fila = TABLA_CLIMA[codigo];

    if (!fila) {
        return { descripcion: 'Sin datos', icono: '❓', fondo: '' };
    }

    return {
        descripcion: fila[0],
        icono: esDia ? fila[1] : fila[2],
        fondo: esDia ? fila[3] : fila[4]
    };
}

function nombreDireccionViento(grados) {
    const direcciones = [
        'Norte', 'Noreste', 'Este', 'Sureste',
        'Sur', 'Suroeste', 'Oeste', 'Noroeste'
    ];
    return direcciones[Math.round(grados / 45) % 8];
}

function nivelUV(indice) {
    if (indice < 3) return 'Bajo';
    if (indice < 6) return 'Moderado';
    if (indice < 8) return 'Alto';
    if (indice < 11) return 'Muy alto';
    return 'Extremo';
}


// =====================================================================
//  CLIMA ACTUAL
// =====================================================================

function mostrarDatosClima(lugar, datos) {
    const actual = datos.current;
    const diario = datos.daily;

    const info = infoClima(actual.weather_code, actual.is_day === 1);
    cambiarFondoClima(info);

    const divDatosClima = document.getElementById('datosClima');
    divDatosClima.innerHTML = '';

    const provincia = lugar.admin1 ? `, ${lugar.admin1}` : '';
    const temperatura = Math.round(actual.temperature_2m);
    const sensacion = Math.round(actual.apparent_temperature);
    const humedad = Math.round(actual.relative_humidity_2m);
    const presion = Math.round(actual.pressure_msl);
    const viento = Math.round(actual.wind_speed_10m);
    const rafagas = Math.round(actual.wind_gusts_10m);
    const direccion = nombreDireccionViento(actual.wind_direction_10m);

    const uv = Math.round(diario.uv_index_max[0]);
    const lluviaMm = diario.precipitation_sum[0];
    const probLluvia = diario.precipitation_probability_max[0] ?? 0;
    const amanecer = diario.sunrise[0].slice(11, 16);
    const atardecer = diario.sunset[0].slice(11, 16);

    // ENCABEZADO Y TEMPERATURA PRINCIPAL
    const encabezado = document.createElement('div');
    encabezado.classList.add('clima-encabezado');

    encabezado.innerHTML = `
        <h2>${lugar.name}${provincia}</h2>

        <div class="clima-resumen">
            <span class="icono-clima-grande">${info.icono}</span>

            <div>
                <p class="temperatura-actual">${temperatura}°C</p>
                <p class="clima-descripcion">${info.descripcion}</p>
            </div>
        </div>
    `;

    divDatosClima.appendChild(encabezado);

    // TARJETAS CON INFORMACIÓN METEOROLÓGICA
    const datosGrid = document.createElement('div');
    datosGrid.classList.add('datos-grid');

    const tarjetas = [
        { icono: '💧', titulo: 'Humedad', valor: `${humedad}%` },
        { icono: '🌡️', titulo: 'Sensación térmica', valor: `${sensacion}°C` },
        {
            icono: '🌬️',
            titulo: 'Viento',
            valor: `${viento} km/h`,
            detalle: `${direccion} · ráfagas ${rafagas} km/h`
        },
        { icono: '🧭', titulo: 'Presión (nivel del mar)', valor: `${presion} hPa` },
        {
            icono: '🕶️',
            titulo: 'Índice UV máximo hoy',
            valor: `${uv}`,
            detalle: nivelUV(uv)
        },
        {
            icono: '☔',
            titulo: 'Lluvia prevista hoy',
            valor: `${lluviaMm} mm`,
            detalle: `Probabilidad: ${probLluvia}%`
        },
        { icono: '🌅', titulo: 'Amanecer', valor: amanecer },
        { icono: '🌇', titulo: 'Atardecer', valor: atardecer }
    ];

    tarjetas.forEach(dato => {
        const tarjeta = document.createElement('div');
        tarjeta.classList.add('dato-card');

        tarjeta.innerHTML = `
            <span class="dato-icono">${dato.icono}</span>
            <p class="dato-titulo">${dato.titulo}</p>
            <strong class="dato-valor">${dato.valor}</strong>
            ${dato.detalle ? `<p class="dato-detalle">${dato.detalle}</p>` : ''}
        `;

        datosGrid.appendChild(tarjeta);
    });

    divDatosClima.appendChild(datosGrid);
}


// =====================================================================
//  TEMPERATURAS MÍNIMA Y MÁXIMA DEL DÍA
// =====================================================================

function mostrarTemperaturasDelDia(datos) {
    const divDatosClima = document.getElementById('datosClima');

    const maxima = Math.round(datos.daily.temperature_2m_max[0]);
    const minima = Math.round(datos.daily.temperature_2m_min[0]);

    // TEMPERATURA MÁXIMA
    const maximaInfo = document.createElement('p');
    maximaInfo.classList.add('temperatura-maxima');

    maximaInfo.innerHTML = `
        <span class="termometro rojo">
            <span class="tubo"></span>
            <span class="bulbo"></span>
        </span>
        Temperatura máxima prevista: ${maxima}°C
    `;

    // TEMPERATURA MÍNIMA
    const minimaInfo = document.createElement('p');
    minimaInfo.classList.add('temperatura-minima');

    minimaInfo.innerHTML = `
        <span class="termometro azul">
            <span class="tubo"></span>
            <span class="bulbo"></span>
        </span>
        Temperatura mínima prevista: ${minima}°C
    `;

    divDatosClima.appendChild(maximaInfo);
    divDatosClima.appendChild(minimaInfo);
}


// =====================================================================
//  PRONÓSTICO POR HORA (próximas 24 horas, una tarjeta cada 3 horas)
// =====================================================================

function mostrarPronosticoPorHora(datos) {
    const divHoras = document.getElementById('pronosticoHoras');
    divHoras.innerHTML = '<h2>Pronóstico por hora</h2>';

    const contenedorHoras = document.createElement('div');
    contenedorHoras.classList.add('pronostico-horas-grid');
    divHoras.appendChild(contenedorHoras);

    const horario = datos.hourly;

    // Buscamos en la lista la hora actual (ej: "2026-12-09T14:00")
    const horaActual = datos.current.time.slice(0, 13) + ':00';
    let inicio = horario.time.indexOf(horaActual);
    if (inicio < 0) inicio = 0;

    for (let i = 0; i < 8; i++) {
        const indice = inicio + i * 3;
        if (indice >= horario.time.length) break;

        const hora = horario.time[indice].slice(11, 16);
        const temperatura = Math.round(horario.temperature_2m[indice]);
        const info = infoClima(
            horario.weather_code[indice],
            horario.is_day[indice] === 1
        );
        const probabilidadLluvia = horario.precipitation_probability[indice] ?? 0;

        const tarjeta = document.createElement('div');
        tarjeta.classList.add('tarjeta-hora');

        tarjeta.innerHTML = `
            <h3>${hora}</h3>
            <span class="icono-clima">${info.icono}</span>
            <p class="temperatura-hora">${temperatura}°C</p>
            <p>${info.descripcion}</p>
            <p>🌧️ Lluvia: ${probabilidadLluvia}%</p>
        `;

        contenedorHoras.appendChild(tarjeta);
    }
}


// =====================================================================
//  PRONÓSTICO DE LOS PRÓXIMOS DÍAS
// =====================================================================

function mostrarPronostico(datos, confianza) {
    const divPronostico = document.getElementById('pronostico');
    divPronostico.innerHTML = '<h2>Pronóstico para los próximos días</h2>';

    const contenedorTarjetas = document.createElement('div');
    contenedorTarjetas.classList.add('pronostico-grid');
    divPronostico.appendChild(contenedorTarjetas);

    const diario = datos.daily;

    diario.time.forEach((fecha, i) => {
        const dia = new Date(fecha + 'T12:00:00');

        let nombreDia = new Intl.DateTimeFormat('es-AR', {
            weekday: 'long'
        }).format(dia);

        if (i === 0) nombreDia = 'Hoy';

        const info = infoClima(diario.weather_code[i], true);
        const probLluvia = diario.precipitation_probability_max[i] ?? 0;

        const tarjeta = document.createElement('div');
        tarjeta.classList.add('tarjeta-clima');

        tarjeta.innerHTML = `
            <h3>${nombreDia}</h3>
            <span class="icono-clima">${info.icono}</span>
            <p>${info.descripcion}</p>
            <p class="maxima">↑ ${Math.round(diario.temperature_2m_max[i])}°C</p>
            <p class="minima">↓ ${Math.round(diario.temperature_2m_min[i])}°C</p>
            <p>🌧️ ${probLluvia}%</p>
            <p class="confianza">🎯 Confianza: ${confianza && confianza[i] ? confianza[i] : '-'}</p>
        `;

        contenedorTarjetas.appendChild(tarjeta);
    });
}


// =====================================================================
//  CAMBIAR FONDO SEGÚN EL CLIMA
//  (usa las imágenes de la carpeta "fondos", igual que antes)
// =====================================================================

function cambiarFondoClima(info) {
    if (info.fondo) {
        document.body.style.backgroundImage = `url("./fondos/${info.fondo}")`;
    }
}


// =====================================================================
//  ALERTAS OFICIALES DEL SMN (las prepara actualizar-alertas.js)
// =====================================================================

async function pedirAlertas() {
    try {
        const r = await fetch('alertas.json?' + Date.now());
        if (!r.ok) return null;
        return await r.json();
    } catch (e) { return null; }
}

// ¿El punto (lat, lon) está dentro del polígono de la alerta?
function puntoEnPoligono(lat, lon, poligono) {
    let dentro = false;
    for (let i = 0, j = poligono.length - 1; i < poligono.length; j = i++) {
        const [yi, xi] = poligono[i], [yj, xj] = poligono[j];
        if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) dentro = !dentro;
    }
    return dentro;
}

function esc(t) {
    return String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function mostrarAlertas(lugar, datos) {
    const div = document.createElement('div');
    div.classList.add('alertas');
    const edad = datos && datos.actualizado ? Date.now() - Date.parse(datos.actualizado) : Infinity;

    if (edad > 3 * 3600 * 1000) {
        div.innerHTML = '<p class="alerta-aviso">⚠️ No se pudieron verificar las alertas oficiales ahora. Consultalas en <a href="https://www.smn.gob.ar/alertas" target="_blank" rel="noopener">smn.gob.ar/alertas</a></p>';
    } else {
        const aqui = datos.alertas.filter(a => a.poligonos.some(p => puntoEnPoligono(lugar.latitude, lugar.longitude, p)));
        const hora = new Date(datos.actualizado).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
        const fecha = iso => iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '';
        const sev = { Minor: 'Leve', Moderate: 'Moderada', Severe: 'Severa', Extreme: 'Extrema' };

        div.innerHTML = aqui.length === 0
            ? `<p class="sin-alertas">✅ Sin alertas oficiales del SMN vigentes para este lugar (verificado a las ${hora}).</p>`
            : aqui.map(a => `
                <div class="alerta sev-${esc(a.severidad)}">
                    <strong>🚨 ${esc(a.evento)} · Severidad ${esc(sev[a.severidad] || a.severidad)}</strong>
                    ${a.hasta ? `<p>Vigente hasta: ${esc(fecha(a.hasta))}</p>` : ''}
                    <details><summary>Ver detalle</summary><p>${esc(a.descripcion)}</p><p>${esc(a.instruccion)}</p></details>
                </div>`).join('') + '<p class="fuente-alertas">Fuente: Servicio Meteorológico Nacional</p>';
    }
    const cont = document.getElementById('datosClima');
    cont.insertBefore(div, cont.firstChild);
}

// =====================================================================
//  AL ABRIR LA APP: botón de ubicación, última ciudad y modo "app instalable"
// =====================================================================

document.getElementById('botonUbicacion').addEventListener('click', usarMiUbicacion);

try {
    const guardado = localStorage.getItem('ultimoLugar');
    if (guardado) mostrarLugar(JSON.parse(guardado));
} catch (e) { /* sin datos guardados */ }

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
}
