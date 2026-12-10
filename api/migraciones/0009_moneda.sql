-- +goose Up
-- E13-MDD · migración de REFERENCIA (US-102, D-219 y D-082). La copia del repositorio del producto llega en el PR gemelo del monorepo y será idéntica (D-122).
-- Moneda (BD-01): el catálogo `moneda` con las monedas de ISO 4217 que tienen unidad menor y una columna `moneda_codigo` en las 8 tablas con importes (persona, perfil_adulto, movimiento_recurrente, movimiento, meta, presupuesto, extracto_tarjeta, deuda). La aplicación sigue solo en pesos: no hay conversión ni multimoneda, y solo `COP` está habilitada.
-- Fuente de la siembra: lista oficial de monedas «list one» de ISO 4217 (`list-one.xml`), publicada por SIX Group (agencia de mantenimiento de ISO 4217), versión con fecha de publicación 2026-09-17: https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml
-- Criterio: se filtró el archivo de SIX (`list-one.xml`, versión del 2026-09-17), que el generador lee de `E13-base-de-datos/fuentes/`, y no una lista escrita a mano. Se toma una fila por código ISO 4217 que (1) no esté marcado como fondo (`IsFund="true"` en `CcyNm`) y (2) tenga unidad menor (`CcyMnrUnts` numérico, no «N.A.»). Quedan 155 monedas.
-- Fuera por la marca de fondo (10): BOV, CHE, CHW, CLF, COU, MXV, USN, UYI, UYW, XAD. Fuera por no tener unidad menor (13): XAG, XAU, XBA, XBB, XBC, XBD, XDR, XPD, XPT, XSU, XTS, XUA, XXX. «Todas las monedas de ISO 4217» se entiende sin fondos, metales ni códigos de prueba o de «sin moneda» (decisión del dueño del 2026-12-10). `decimales` es la unidad menor de la lista y nunca es nulo.
-- `nombre` es el de la lista, en inglés. Si la aplicación muestra monedas algún día, el nombre en español irá en los textos de la aplicación, no en la base.
-- Unidad de los importes: todo importe se guarda en la unidad menor de la moneda de su fila, con `moneda.decimales` tomado de ISO 4217. Para `COP` siguen siendo centavos (2 decimales) y ningún dato cambia. Como solo `COP` está habilitada y no hay conversión, el API y las apps todavía no leen `decimales` y usan 100.
-- Solo `COP` habilitada, y no se puede habilitar otra: `ck_moneda_solo_cop` falla si una fila distinta de `COP` queda con `habilitada` verdadera. Esta restricción se levanta cuando el código use `moneda.decimales` en lugar de 100 para pasar entre la unidad menor y la mayor; hasta entonces habilitar otra moneda haría que los importes se leyeran mal.
-- `moneda_codigo char(3) NOT NULL DEFAULT 'COP'` con llave a `moneda(codigo)` (`ON DELETE RESTRICT`). Las filas que ya existen quedan en `COP` por el valor por defecto (en PostgreSQL 11 o posterior no reescribe la tabla) y ninguna otra columna cambia.
-- Rechazo de una moneda no habilitada: la llave solo prueba que la moneda exista en el catálogo (las 155 existen), no que esté habilitada, y un CHECK no puede consultar otra tabla. Por eso una sola función, `fn_moneda_habilitada()`, la comparten ocho disparadores `BEFORE INSERT OR UPDATE OF moneda_codigo` (uno por tabla, error 23514), como los demás disparadores de integridad de la 0001: la regla vive en la base y no depende del API. No se usa una llave compuesta con una columna `habilitada` copiada en cada tabla: costaría una columna y un índice más por tabla y habría que mantenerla al habilitar una moneda. Un valor nulo lo rechaza el NOT NULL, no el disparador. Los disparadores consultan `moneda.habilitada`, así que aceptarán otra moneda en cuanto se levante `ck_moneda_solo_cop`, sin cambios.
-- `COP` no se puede deshabilitar ni borrar, aunque ninguna fila la use (la llave `RESTRICT` solo la protege mientras hay filas): `ck_moneda_cop_habilitada` (`codigo <> 'COP' OR habilitada`) impide deshabilitarla y `fn_moneda_cop_intocable()` falla (23514) en `DELETE`, en un `UPDATE` que cambie su `codigo` y en `TRUNCATE`. Son dos restricciones separadas a propósito: `ck_moneda_solo_cop` se levanta algún día y esta no. Un CHECK no ve los borrados, por eso el borrado va en un disparador.
-- Permisos: `moneda` es un catálogo de solo lectura para el rol de la aplicación, igual que `categoria` y `finalidad` (solo `SELECT`; modelo de datos 3.8). Esta migración no otorga ni quita permisos: la tabla nace del rol migrador y el repositorio del producto la agrega a su lista de tablas de solo lectura (`tablasDeSoloLectura`, `api/src/bd/rol.go`), que decide los permisos de cada tabla nueva; si no está ahí, la aplicación recibe `INSERT`, `UPDATE` y `DELETE` sobre el catálogo.
CREATE TABLE moneda (
    codigo char(3) NOT NULL,
    numero char(3) NOT NULL,
    nombre text NOT NULL,
    decimales smallint NOT NULL,
    habilitada boolean NOT NULL DEFAULT false,
    CONSTRAINT pk_moneda PRIMARY KEY (codigo),
    CONSTRAINT uq_moneda_numero UNIQUE (numero),
    CONSTRAINT ck_moneda_codigo CHECK (codigo ~ '^[A-Z]{3}$'),
    CONSTRAINT ck_moneda_numero CHECK (numero ~ '^[0-9]{3}$'),
    CONSTRAINT ck_moneda_nombre CHECK (nombre = btrim(nombre) AND char_length(nombre) BETWEEN 1 AND 80),
    CONSTRAINT ck_moneda_decimales CHECK (decimales BETWEEN 0 AND 4),
    CONSTRAINT ck_moneda_solo_cop CHECK (NOT habilitada OR codigo = 'COP'),
    CONSTRAINT ck_moneda_cop_habilitada CHECK (codigo <> 'COP' OR habilitada)
);

INSERT INTO moneda (codigo, numero, nombre, decimales, habilitada) VALUES
    ('AED', '784', 'UAE Dirham', 2, false),
    ('AFN', '971', 'Afghani', 2, false),
    ('ALL', '008', 'Lek', 2, false),
    ('AMD', '051', 'Armenian Dram', 2, false),
    ('AOA', '973', 'Kwanza', 2, false),
    ('ARS', '032', 'Argentine Peso', 2, false),
    ('AUD', '036', 'Australian Dollar', 2, false),
    ('AWG', '533', 'Aruban Florin', 2, false),
    ('AZN', '944', 'Azerbaijan Manat', 2, false),
    ('BAM', '977', 'Convertible Mark', 2, false),
    ('BBD', '052', 'Barbados Dollar', 2, false),
    ('BDT', '050', 'Taka', 2, false),
    ('BHD', '048', 'Bahraini Dinar', 3, false),
    ('BIF', '108', 'Burundi Franc', 0, false),
    ('BMD', '060', 'Bermudian Dollar', 2, false),
    ('BND', '096', 'Brunei Dollar', 2, false),
    ('BOB', '068', 'Boliviano', 2, false),
    ('BRL', '986', 'Brazilian Real', 2, false),
    ('BSD', '044', 'Bahamian Dollar', 2, false),
    ('BTN', '064', 'Ngultrum', 2, false),
    ('BWP', '072', 'Pula', 2, false),
    ('BYN', '933', 'Belarusian Ruble', 2, false),
    ('BZD', '084', 'Belize Dollar', 2, false),
    ('CAD', '124', 'Canadian Dollar', 2, false),
    ('CDF', '976', 'Congolese Franc', 2, false),
    ('CHF', '756', 'Swiss Franc', 2, false),
    ('CLP', '152', 'Chilean Peso', 0, false),
    ('CNY', '156', 'Yuan Renminbi', 2, false),
    ('COP', '170', 'Colombian Peso', 2, true),
    ('CRC', '188', 'Costa Rican Colon', 2, false),
    ('CUP', '192', 'Cuban Peso', 2, false),
    ('CVE', '132', 'Cabo Verde Escudo', 2, false),
    ('CZK', '203', 'Czech Koruna', 2, false),
    ('DJF', '262', 'Djibouti Franc', 0, false),
    ('DKK', '208', 'Danish Krone', 2, false),
    ('DOP', '214', 'Dominican Peso', 2, false),
    ('DZD', '012', 'Algerian Dinar', 2, false),
    ('EGP', '818', 'Egyptian Pound', 2, false),
    ('ERN', '232', 'Nakfa', 2, false),
    ('ETB', '230', 'Ethiopian Birr', 2, false),
    ('EUR', '978', 'Euro', 2, false),
    ('FJD', '242', 'Fiji Dollar', 2, false),
    ('FKP', '238', 'Falkland Islands Pound', 2, false),
    ('GBP', '826', 'Pound Sterling', 2, false),
    ('GEL', '981', 'Lari', 2, false),
    ('GHS', '936', 'Ghana Cedi', 2, false),
    ('GIP', '292', 'Gibraltar Pound', 2, false),
    ('GMD', '270', 'Dalasi', 2, false),
    ('GNF', '324', 'Guinean Franc', 0, false),
    ('GTQ', '320', 'Quetzal', 2, false),
    ('GYD', '328', 'Guyana Dollar', 2, false),
    ('HKD', '344', 'Hong Kong Dollar', 2, false),
    ('HNL', '340', 'Lempira', 2, false),
    ('HTG', '332', 'Gourde', 2, false),
    ('HUF', '348', 'Forint', 2, false),
    ('IDR', '360', 'Rupiah', 2, false),
    ('ILS', '376', 'New Israeli Sheqel', 2, false),
    ('INR', '356', 'Indian Rupee', 2, false),
    ('IQD', '368', 'Iraqi Dinar', 3, false),
    ('IRR', '364', 'Iranian Rial', 2, false),
    ('ISK', '352', 'Iceland Krona', 0, false),
    ('JMD', '388', 'Jamaican Dollar', 2, false),
    ('JOD', '400', 'Jordanian Dinar', 3, false),
    ('JPY', '392', 'Yen', 0, false),
    ('KES', '404', 'Kenyan Shilling', 2, false),
    ('KGS', '417', 'Som', 2, false),
    ('KHR', '116', 'Riel', 2, false),
    ('KMF', '174', 'Comorian Franc', 0, false),
    ('KPW', '408', 'North Korean Won', 2, false),
    ('KRW', '410', 'Won', 0, false),
    ('KWD', '414', 'Kuwaiti Dinar', 3, false),
    ('KYD', '136', 'Cayman Islands Dollar', 2, false),
    ('KZT', '398', 'Tenge', 2, false),
    ('LAK', '418', 'Lao Kip', 2, false),
    ('LBP', '422', 'Lebanese Pound', 2, false),
    ('LKR', '144', 'Sri Lanka Rupee', 2, false),
    ('LRD', '430', 'Liberian Dollar', 2, false),
    ('LSL', '426', 'Loti', 2, false),
    ('LYD', '434', 'Libyan Dinar', 3, false),
    ('MAD', '504', 'Moroccan Dirham', 2, false),
    ('MDL', '498', 'Moldovan Leu', 2, false),
    ('MGA', '969', 'Malagasy Ariary', 2, false),
    ('MKD', '807', 'Denar', 2, false),
    ('MMK', '104', 'Kyat', 2, false),
    ('MNT', '496', 'Tugrik', 2, false),
    ('MOP', '446', 'Pataca', 2, false),
    ('MRU', '929', 'Ouguiya', 2, false),
    ('MUR', '480', 'Mauritius Rupee', 2, false),
    ('MVR', '462', 'Rufiyaa', 2, false),
    ('MWK', '454', 'Malawi Kwacha', 2, false),
    ('MXN', '484', 'Mexican Peso', 2, false),
    ('MYR', '458', 'Malaysian Ringgit', 2, false),
    ('MZN', '943', 'Mozambique Metical', 2, false),
    ('NAD', '516', 'Namibia Dollar', 2, false),
    ('NGN', '566', 'Naira', 2, false),
    ('NIO', '558', 'Cordoba Oro', 2, false),
    ('NOK', '578', 'Norwegian Krone', 2, false),
    ('NPR', '524', 'Nepalese Rupee', 2, false),
    ('NZD', '554', 'New Zealand Dollar', 2, false),
    ('OMR', '512', 'Rial Omani', 3, false),
    ('PAB', '590', 'Balboa', 2, false),
    ('PEN', '604', 'Sol', 2, false),
    ('PGK', '598', 'Kina', 2, false),
    ('PHP', '608', 'Philippine Peso', 2, false),
    ('PKR', '586', 'Pakistan Rupee', 2, false),
    ('PLN', '985', 'Zloty', 2, false),
    ('PYG', '600', 'Guarani', 0, false),
    ('QAR', '634', 'Qatari Rial', 2, false),
    ('RON', '946', 'Romanian Leu', 2, false),
    ('RSD', '941', 'Serbian Dinar', 2, false),
    ('RUB', '643', 'Russian Ruble', 2, false),
    ('RWF', '646', 'Rwanda Franc', 0, false),
    ('SAR', '682', 'Saudi Riyal', 2, false),
    ('SBD', '090', 'Solomon Islands Dollar', 2, false),
    ('SCR', '690', 'Seychelles Rupee', 2, false),
    ('SDG', '938', 'Sudanese Pound', 2, false),
    ('SEK', '752', 'Swedish Krona', 2, false),
    ('SGD', '702', 'Singapore Dollar', 2, false),
    ('SHP', '654', 'Saint Helena Pound', 2, false),
    ('SLE', '925', 'Leone', 2, false),
    ('SOS', '706', 'Somali Shilling', 2, false),
    ('SRD', '968', 'Surinam Dollar', 2, false),
    ('SSP', '728', 'South Sudanese Pound', 2, false),
    ('STN', '930', 'Dobra', 2, false),
    ('SVC', '222', 'El Salvador Colon', 2, false),
    ('SYP', '760', 'Syrian Pound', 2, false),
    ('SZL', '748', 'Lilangeni', 2, false),
    ('THB', '764', 'Baht', 2, false),
    ('TJS', '972', 'Somoni', 2, false),
    ('TMT', '934', 'Turkmenistan New Manat', 2, false),
    ('TND', '788', 'Tunisian Dinar', 3, false),
    ('TOP', '776', 'Pa’anga', 2, false),
    ('TRY', '949', 'Turkish Lira', 2, false),
    ('TTD', '780', 'Trinidad and Tobago Dollar', 2, false),
    ('TWD', '901', 'New Taiwan Dollar', 2, false),
    ('TZS', '834', 'Tanzanian Shilling', 2, false),
    ('UAH', '980', 'Hryvnia', 2, false),
    ('UGX', '800', 'Uganda Shilling', 0, false),
    ('USD', '840', 'US Dollar', 2, false),
    ('UYU', '858', 'Peso Uruguayo', 2, false),
    ('UZS', '860', 'Uzbekistan Sum', 2, false),
    ('VED', '926', 'Bolívar Soberano', 2, false),
    ('VES', '928', 'Bolívar Soberano', 2, false),
    ('VND', '704', 'Dong', 0, false),
    ('VUV', '548', 'Vatu', 0, false),
    ('WST', '882', 'Tala', 2, false),
    ('XAF', '950', 'CFA Franc BEAC', 0, false),
    ('XCD', '951', 'East Caribbean Dollar', 2, false),
    ('XCG', '532', 'Caribbean Guilder', 2, false),
    ('XOF', '952', 'CFA Franc BCEAO', 0, false),
    ('XPF', '953', 'CFP Franc', 0, false),
    ('YER', '886', 'Yemeni Rial', 2, false),
    ('ZAR', '710', 'Rand', 2, false),
    ('ZMW', '967', 'Zambian Kwacha', 2, false),
    ('ZWG', '924', 'Zimbabwe Gold', 2, false);

-- +goose StatementBegin
CREATE FUNCTION fn_moneda_habilitada() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.moneda_codigo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM moneda WHERE codigo = NEW.moneda_codigo AND habilitada) THEN
        RAISE EXCEPTION 'la moneda % no está habilitada', NEW.moneda_codigo USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION fn_moneda_cop_intocable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        RAISE EXCEPTION 'moneda no se vacía: COP no se borra' USING ERRCODE = '23514';
    ELSIF TG_OP = 'DELETE' AND OLD.codigo = 'COP' THEN
        RAISE EXCEPTION 'COP no se puede borrar' USING ERRCODE = '23514';
    ELSIF TG_OP = 'UPDATE' AND OLD.codigo = 'COP' AND NEW.codigo <> OLD.codigo THEN
        RAISE EXCEPTION 'el código de COP no se puede cambiar' USING ERRCODE = '23514';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER tr_moneda_cop_intocable BEFORE DELETE OR UPDATE OF codigo ON moneda
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_cop_intocable();
CREATE TRIGGER tr_moneda_sin_vaciar BEFORE TRUNCATE ON moneda
    FOR EACH STATEMENT EXECUTE FUNCTION fn_moneda_cop_intocable();

ALTER TABLE persona ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE persona ADD CONSTRAINT fk_persona_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_persona_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON persona
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN persona.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE perfil_adulto ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE perfil_adulto ADD CONSTRAINT fk_perfil_adulto_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_perfil_adulto_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON perfil_adulto
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN perfil_adulto.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE movimiento_recurrente ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE movimiento_recurrente ADD CONSTRAINT fk_movimiento_recurrente_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_movimiento_recurrente_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON movimiento_recurrente
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN movimiento_recurrente.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE movimiento ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE movimiento ADD CONSTRAINT fk_movimiento_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_movimiento_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON movimiento
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN movimiento.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE meta ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE meta ADD CONSTRAINT fk_meta_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_meta_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON meta
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN meta.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE presupuesto ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE presupuesto ADD CONSTRAINT fk_presupuesto_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_presupuesto_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON presupuesto
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN presupuesto.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE extracto_tarjeta ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE extracto_tarjeta ADD CONSTRAINT fk_extracto_tarjeta_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_extracto_tarjeta_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON extracto_tarjeta
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN extracto_tarjeta.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
ALTER TABLE deuda ADD COLUMN moneda_codigo char(3) NOT NULL DEFAULT 'COP';
ALTER TABLE deuda ADD CONSTRAINT fk_deuda_moneda_codigo FOREIGN KEY (moneda_codigo) REFERENCES moneda (codigo) ON DELETE RESTRICT;
CREATE TRIGGER tr_deuda_moneda_habilitada BEFORE INSERT OR UPDATE OF moneda_codigo ON deuda
    FOR EACH ROW EXECUTE FUNCTION fn_moneda_habilitada();
COMMENT ON COLUMN deuda.moneda_codigo IS 'Moneda de los importes de la fila (ISO 4217). Hoy siempre `COP`: la base rechaza una moneda no habilitada (disparador de esta tabla). Los importes están en la unidad menor de la moneda (`moneda.decimales`); en `COP`, centavos (D-082).';
COMMENT ON TABLE moneda IS 'Catálogo de las monedas de ISO 4217. Solo `COP` está habilitada, y `COP` no se deshabilita ni se borra: la base rechaza habilitar otra y rechaza una fila con una moneda no habilitada. Es un catálogo de solo lectura para el rol de la aplicación. Los importes de cada fila están en la unidad menor de su moneda (`decimales`); en `COP`, centavos (D-082).';
COMMENT ON COLUMN moneda.codigo IS 'Código alfabético de tres letras de ISO 4217 (`COP`). Es la clave natural: las demás tablas lo guardan en `moneda_codigo`.';
COMMENT ON COLUMN moneda.numero IS 'Código numérico de ISO 4217, con ceros a la izquierda (`170` para `COP`, `008` para `ALL`); por eso es texto.';
COMMENT ON COLUMN moneda.nombre IS 'Nombre de la moneda según la lista de ISO 4217, en inglés (`Colombian Peso`).';
COMMENT ON COLUMN moneda.decimales IS 'Dígitos de la unidad menor según ISO 4217 (`COP`: 2, centavos). El código aún no lo lee: la aplicación usa 100 porque solo `COP` está habilitada.';
COMMENT ON COLUMN moneda.habilitada IS 'Verdadero si la aplicación acepta la moneda. Solo `COP` (`ck_moneda_solo_cop`), y `COP` siempre (`ck_moneda_cop_habilitada`).';

-- +goose Down
-- Solo `COP` está habilitada y las filas solo pueden estar en ella: quitar las columnas no pierde ningún dato.
DROP TRIGGER IF EXISTS tr_deuda_moneda_habilitada ON deuda;
DROP TRIGGER IF EXISTS tr_extracto_tarjeta_moneda_habilitada ON extracto_tarjeta;
DROP TRIGGER IF EXISTS tr_presupuesto_moneda_habilitada ON presupuesto;
DROP TRIGGER IF EXISTS tr_meta_moneda_habilitada ON meta;
DROP TRIGGER IF EXISTS tr_movimiento_moneda_habilitada ON movimiento;
DROP TRIGGER IF EXISTS tr_movimiento_recurrente_moneda_habilitada ON movimiento_recurrente;
DROP TRIGGER IF EXISTS tr_perfil_adulto_moneda_habilitada ON perfil_adulto;
DROP TRIGGER IF EXISTS tr_persona_moneda_habilitada ON persona;
DROP FUNCTION IF EXISTS fn_moneda_habilitada();
ALTER TABLE deuda DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE extracto_tarjeta DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE presupuesto DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE meta DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE movimiento DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE movimiento_recurrente DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE perfil_adulto DROP COLUMN IF EXISTS moneda_codigo;
ALTER TABLE persona DROP COLUMN IF EXISTS moneda_codigo;
DROP TABLE IF EXISTS moneda;
DROP FUNCTION IF EXISTS fn_moneda_cop_intocable();
