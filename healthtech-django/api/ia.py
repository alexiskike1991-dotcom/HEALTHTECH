"""Análisis de hojas de dosificación TACO con Gemini (separado de las vistas para poder probarlo)."""
import base64
import io
import json
import logging

from django.conf import settings
from PIL import Image

logger = logging.getLogger(__name__)

DIAS = ('lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo')

ESQUEMA_RECETA = {
    'type': 'object',
    'properties': {
        'rut_paciente': {'type': ['string', 'null']},
        'nombre_paciente': {'type': ['string', 'null']},
        'inr_actual': {'type': ['string', 'null']},
        'rango_terapeutico': {'type': ['string', 'null']},
        'medico': {'type': ['string', 'null']},
        'fecha_control': {'type': ['string', 'null']},
        'fecha_ultimo_control': {'type': ['string', 'null']},
        'diagnosticos': {'type': 'array', 'items': {'type': 'string'}},
        'historial_inr': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'fecha': {'type': ['string', 'null']},
                    'inr': {'type': ['string', 'null']},
                },
                'required': ['fecha', 'inr'],
            },
        },
        'medicamentos': {
            'type': 'array',
            'items': {
                'type': 'object',
                'properties': {
                    'nombre': {'type': 'string'},
                    'dosis_diaria': {
                        'type': 'object',
                        'properties': {dia: {'type': ['string', 'null']} for dia in DIAS},
                        'required': list(DIAS),
                    },
                },
                'required': ['nombre', 'dosis_diaria'],
            },
        },
    },
    'required': ['rut_paciente', 'nombre_paciente', 'inr_actual', 'rango_terapeutico', 'medico', 'fecha_control',
                 'fecha_ultimo_control', 'diagnosticos', 'historial_inr', 'medicamentos'],
}

INSTRUCCIONES_RECETA = '''
Lee solamente lo que se distingue en esta hoja de dosificación TACO.
Extrae el RUT del PACIENTE (rut_paciente): es el que aparece en el encabezado junto al nombre del paciente, con formato como 12.345.678-9 o 12345678-9. No uses el RUT del médico (suele estar al pie, junto a "Validado por") ni el código de barras; si no se distingue con claridad, null.
Extrae el nombre completo del paciente (nombre_paciente) tal como está escrito en el encabezado; si no se distingue, null.
Extrae literalmente el INR y el rango terapéutico; si no son legibles escribe null.
Extrae el nombre completo del médico o profesional que valida, firma o atiende la hoja (campo medico); si no aparece, null.
Extrae la fecha del PRÓXIMO control (fecha_control) y la fecha del ÚLTIMO control (fecha_ultimo_control),
ambas en formato YYYY-MM-DD (día/mes/año chileno: 05/11/2026 es 2026-11-05); si no se distingue con claridad, null.
Extrae TODOS los diagnósticos que aparezcan escritos en la hoja, uno por elemento de la lista diagnosticos,
tal como están escritos; si no hay ninguno, lista vacía.
Si hay una tabla con columnas Fecha e INR, copia TODAS sus filas en historial_inr, de la más reciente a la más antigua:
fecha en formato YYYY-MM-DD (solo la fecha, sin hora; día/mes/año chileno) e inr tal como está escrito (ej. 1.5).
Si no hay tabla, lista vacía.
Extrae nombre del medicamento y gramaje solo si aparecen claramente.
Copia la dosis EXACTAMENTE como aparece para lunes a domingo,
incluyendo fracciones como 1+1/4 o 1+1/2. Si alguna dosis no se distingue, escribe null.
Usa las claves miercoles y sabado sin tildes.
No interpretes resultados ni indiques cambios en el tratamiento.
Devuelve únicamente el JSON solicitado.
'''


class IAConfigError(Exception):
    """Falta configuración del servicio de IA (clave API)."""


class IAResponseError(Exception):
    """La IA falló o devolvió un formato inesperado."""


def analizar_hoja_con_gemini(imagen_jpeg: bytes) -> dict:
    if not settings.GEMINI_API_KEY:
        raise IAConfigError('Falta configurar GEMINI_API_KEY en el servidor.')
    try:
        from google import genai  
        cliente = genai.Client(api_key=settings.GEMINI_API_KEY)
        interaccion = cliente.interactions.create(
            model=settings.GEMINI_MODEL,
            input=[
                {'type': 'text', 'text': INSTRUCCIONES_RECETA},
                {'type': 'image', 'data': base64.b64encode(imagen_jpeg).decode('utf-8'),
                 'mime_type': 'image/jpeg'},
            ],
            response_format={'type': 'text', 'mime_type': 'application/json', 'schema': ESQUEMA_RECETA},
            store=False,
        )
        datos = json.loads(interaccion.output_text or '')
    except (ValueError, json.JSONDecodeError) as exc:
        logger.exception('Gemini devolvió JSON inválido')
        raise IAResponseError('La IA no devolvió datos válidos. Prueba una foto más nítida.') from exc
    except Exception as exc:
        logger.exception('Fallo al consultar Gemini')
        raise IAResponseError('No se pudo analizar la receta en este momento.') from exc

    if not isinstance(datos, dict) or not isinstance(datos.get('medicamentos'), list):
        raise IAResponseError('La IA no devolvió datos válidos. Prueba una foto más nítida.')
    return datos


def normalizar_imagen(archivo) -> bytes:
    """Verifica que sea una imagen real, la re-codifica a JPEG y descarta metadatos."""
    imagen = Image.open(archivo)
    imagen.verify()
    archivo.seek(0)
    imagen = Image.open(archivo).convert('RGB')
    buffer = io.BytesIO()
    imagen.save(buffer, format='JPEG', quality=90)
    return buffer.getvalue()
