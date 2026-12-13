"""RUT chileno: normalizar y validar con el dígito verificador (módulo 11)."""
import re
from itertools import cycle


def digito_verificador(cuerpo: str) -> str:
    suma = sum(int(d) * f for d, f in zip(reversed(cuerpo), cycle(range(2, 8))))
    resto = 11 - suma % 11
    return '0' if resto == 11 else 'K' if resto == 10 else str(resto)


def normalizar_rut(texto):
    """'17.821.966-9' / '178219669' -> '17821966-9'. Devuelve None si no es un RUT válido."""
    if not isinstance(texto, str):
        return None
    limpio = re.sub(r'[^0-9kK]', '', texto).upper()
    if not 8 <= len(limpio) <= 9:
        return None
    cuerpo, dv = limpio[:-1], limpio[-1]
    if not cuerpo.isdigit() or digito_verificador(cuerpo) != dv:
        return None
    return f'{int(cuerpo)}-{dv}'
