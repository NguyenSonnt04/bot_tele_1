import { partnerBasePath } from './partner-links';

const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const json = (schema: object) => ({ 'application/json': { schema } });
const object = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: 'object', required, properties });
const array = (items: object) => ({ type: 'array', items });
const text = (example: string) => ({ type: 'string', example });
const integer = (example: number) => ({ type: 'integer', example });
const money = (value: number) => ({ oneOf: [integer(value), { type: 'string', pattern: '^[0-9]+$' }], example: value });
const sku = { ...text('123'), pattern: '^[1-9][0-9]{0,17}$', description: 'Trường id của sản phẩm.' };
const walletId = { ...text('9'), description: 'Mã ví trả về từ GET /balance.' };
const orderCode = text('PA9ABCDEF123456');
const idempotencyKey = { ...text('shop-2026-001'), pattern: '^[a-zA-Z0-9_.:-]{1,150}$', description: 'Mã duy nhất cho mỗi đơn của ví.' };
const parameter = (name: string, schema: object, location = 'path') => ({ name, in: location, required: true, schema });
const error = (description: string) => ({ description, content: json(ref('Error')) });
function responses(schema: object, description: string, purchase = false) {
  return {
    [purchase ? '201' : '200']: { description, content: json(schema) },
    '400': error('Tham số không hợp lệ. Kiểm tra định dạng và giới hạn số lượng.'),
    '401': error('Key sai, đã bị thu hồi hoặc tài khoản bị khóa.'),
    '404': error('Không tìm thấy dữ liệu thuộc shop của bạn.'),
    ...(purchase ? { '409': error('Sai ví, thiếu tiền hoặc hàng, giá vượt trần hoặc mã yêu cầu đã dùng cho đơn khác.') } : {}),
  };
}

export function partnerOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'API đối tác', version: '2.0.0',
      description: [
        'Trong chat riêng với bot, chọn **API → Sao chép key**. Chọn **Authorize**, dán key vào bearerAuth (không thêm chữ Bearer) hoặc dùng X-Api-Key.',
        '1. Gọi **GET /balance** để lấy walletId. Key tạo trong Telegram dùng chung ví với bot. Chọn **Nạp tiền** trong bot để nạp ví. Mua qua API hoặc Telegram đều trừ vào số dư này. Key do shop cấp cho tài khoản không liên kết Telegram dùng ví riêng. Mọi số tiền đều tính bằng VND nguyên.',
        '2. Gọi **GET /products** để lấy id làm sku. Kiểm tra số lượng và giá trước khi mua.',
        '3. **POST /orders trừ tiền thật và xuất hàng ngay.** Mỗi đơn cần một idempotencyKey riêng. Nếu mất phản hồi, tra cứu bằng **GET /orders/by-key/{idempotencyKey}**. Khi chưa xác minh được đơn, hãy đối soát với shop trước khi mua tiếp.',
        '4. Dùng orderId để tra cứu đơn. Giữ bí mật API Key và nội dung items. Đổi key trong bot sẽ vô hiệu hóa key cũ.',
      ].join('\n\n'),
    },
    servers: [{ url: partnerBasePath }],
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
    tags: [{ name: 'Ví' }, { name: 'Sản phẩm' }, { name: 'Đơn hàng' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'Authorization: Bearer botp_…' },
        apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
      },
      schemas: {
        Balance: object({ walletId, balanceVnd: money(200000) }),
        Product: object({
          id: sku, name: text('Gói tiêu chuẩn'), description: { type: 'string', nullable: true },
          price: money(50000), stock: integer(12), min_quantity: integer(1), maxQuantity: integer(10),
        }),
        Stock: object({ available: integer(12), unitCostVnd: money(50000),
          earliestExpiresAt: { type: 'string', format: 'date-time', nullable: true, example: null } }),
        OrderRequest: object({
          sku, walletId, quantity: { ...integer(1), minimum: 1, maximum: 100000 },
          idempotencyKey,
          maxTotalCostVnd: { ...money(50000), description: 'Tổng tiền tối đa cho cả đơn, phải lớn hơn 0.' },
          customerReference: { ...text('DH-001'), maxLength: 150 },
          minRemainingMinutes: { type: 'integer', enum: [0], default: 0, description: 'Kho hiện chưa có hạn dùng từng món.' },
        }, ['sku', 'quantity', 'walletId', 'idempotencyKey', 'maxTotalCostVnd']),
        Order: object({ orderId: orderCode, costVnd: money(50000), status: text('COMPLETED'),
          items: array(object({ content: text('Nội dung giao hàng mẫu'), expiresAt: { type: 'string', format: 'date-time', nullable: true, example: null } })) }),
        OrderByKey: { allOf: [ref('Order'), object({ idempotencyKey, sku, quantity: integer(1) })] },
        Error: object({ statusCode: integer(401), message: text('API token không hợp lệ.'), error: text('Unauthorized') }),
      },
    },
    paths: {
      '/balance': { get: { tags: ['Ví'], operationId: 'getBalance', summary: 'Xem số dư và mã ví', responses: responses(ref('Balance'), 'Ví trả trước') } },
      '/products': { get: { tags: ['Sản phẩm'], operationId: 'listProducts', summary: 'Liệt kê sản phẩm trong kho nội bộ',
        responses: responses(object({ products: array(ref('Product')) }), 'Giá tại số lượng tối thiểu và tồn kho hiện tại') } },
      '/products/{sku}': { get: { tags: ['Sản phẩm'], operationId: 'getProduct', summary: 'Xem chi tiết sản phẩm',
        parameters: [parameter('sku', sku)], responses: responses(ref('Product'), 'Sản phẩm') } },
      '/stock': { get: { tags: ['Sản phẩm'], operationId: 'getStock', summary: 'Kiểm tra tồn kho và đơn giá',
        parameters: [parameter('sku', sku, 'query')], responses: responses(ref('Stock'), 'Tồn kho tại thời điểm truy vấn, chưa giữ hàng') } },
      '/orders': { post: { tags: ['Đơn hàng'], operationId: 'createOrder', summary: 'Mua hàng và trừ tiền thật',
        description: 'Yêu cầu trùng cùng khóa và nội dung sẽ trả đơn gốc. Nếu mất phản hồi, hãy tra cứu bằng GET /orders/by-key/{idempotencyKey}.',
        requestBody: { required: true, content: json(ref('OrderRequest')) }, responses: responses(ref('Order'), 'Đơn đã giao hoặc đơn gốc khi gửi lại', true) } },
      '/orders/by-key/{idempotencyKey}': { get: { tags: ['Đơn hàng'], operationId: 'getOrderByKey',
        summary: 'Tra cứu đơn của ví hiện tại sau khi mất phản hồi mua hàng',
        description: 'Chỉ đọc. Đối chiếu idempotencyKey, sku, quantity và trạng thái COMPLETED trước khi cấp hàng. HTTP 404 chưa chứng minh ví chưa bị trừ.',
        parameters: [parameter('idempotencyKey', idempotencyKey)], responses: {
          ...responses(ref('OrderByKey'), 'Đơn đã giao của ví hiện tại'), '409': error('Đơn chưa hoàn tất hoặc chưa đủ hàng. Cần đối soát.'),
        } } },
      '/orders/{orderCode}': { get: { tags: ['Đơn hàng'], operationId: 'getOrder', summary: 'Tra cứu hàng đã giao bằng orderId',
        parameters: [parameter('orderCode', orderCode)], responses: responses(ref('Order'), 'Đơn của ví hiện tại') } },
    },
  };
}

export function partnerDocsHtml() {
  return `<!doctype html>
<html lang="vi"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>API đối tác v2 · Tài liệu tích hợp</title>
<link rel="stylesheet" href="${partnerBasePath}/docs/swagger-ui.css">
<style>body{margin:0;background:#fafafa}.swagger-ui .info{margin:28px 0}.swagger-ui .info .title{font-size:30px}</style>
</head><body><div id="swagger-ui"></div>
<script src="${partnerBasePath}/docs/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:'${partnerBasePath}/openapi.json',dom_id:'#swagger-ui',validatorUrl:null,
persistAuthorization:false,displayRequestDuration:true,deepLinking:true,defaultModelsExpandDepth:-1})</script>
</body></html>`;
}
