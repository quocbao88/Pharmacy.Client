import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule, formatDate } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule, FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';
import { ProductService, ProductDto, BatchDto, CreateProductRequest, CreateBatchRequest, StockMovementDto, StockReportItem } from '../../core/services/product.service';
import { AuthService } from '../../core/services/auth.service';
import { OrderService, OrderDto } from '../../core/services/order.service';
import { MedicineReportExportService, MedicineReportRow } from './medicine-report-export.service';

const CATEGORIES = ['Kháng sinh','Giảm đau - Hạ sốt','Tim mạch','Hô hấp','Tiêu hóa','Da liễu','Thần kinh','Nội tiết - Đái tháo đường','Vitamin - Khoáng chất','Sản phụ khoa','Nhãn khoa','Tai mũi họng','Khác'];
const DOSAGE_FORMS = ['Viên nén','Viên nang','Viên sủi','Siro','Dung dịch uống','Dung dịch tiêm','Kem bôi','Gel bôi','Nhỏ mắt','Nhỏ tai','Xịt mũi','Băng dán','Bột pha','Khác'];

type LoadState = 'loading' | 'ready' | 'error';
type HistoryTab = 'batches' | 'sales' | 'modifications';

@Component({
  selector: 'app-products',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  template: `
    <div class="products-page">
      <header class="page-header">
        <div>
          <h2>Thuốc &amp; tồn kho</h2>
          <p class="subtitle">{{ products.length }} mặt hàng trong danh mục</p>
        </div>
        <div class="inventory-header-actions">
          <button type="button" (click)="openReportModal()" class="btn btn-secondary">
            <i class="fa-solid fa-file-invoice" aria-hidden="true"></i> Xuất báo cáo
          </button>
          <button type="button" *ngIf="isAdmin()" (click)="openAddModal()" class="btn btn-primary" id="btn-add-product">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> Thêm thuốc
          </button>
        </div>
      </header>

      <section class="inventory-card" aria-label="Danh sách thuốc">
        <div class="inventory-tools">
          <div class="inventory-toolbar">
            <div class="search-box">
              <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
              <input type="search" [(ngModel)]="searchQuery" (ngModelChange)="applyFilter()"
                     placeholder="Tìm thuốc hoặc số lô" aria-label="Tìm thuốc hoặc số lô" class="form-control" id="search-product" />
            </div>
            <label class="inventory-mobile-filter">
              <span>Lọc</span>
              <select class="form-control" [ngModel]="activeTab" (ngModelChange)="setTab($event)" aria-label="Lọc thuốc">
                <option *ngFor="let filter of filters" [value]="filter.id">{{ filter.label }}</option>
              </select>
            </label>
          </div>
          <div class="inventory-filters" role="group" aria-label="Lọc thuốc">
            <button *ngFor="let filter of filters" type="button" class="inventory-filter" [class.active]="activeTab === filter.id"
                    [attr.aria-pressed]="activeTab === filter.id" (click)="setTab(filter.id)">
              {{ filter.label }}
              <span class="badge" *ngIf="filter.id === 'lowStock' && lowStockCount > 0">{{ lowStockCount }}</span>
              <span class="badge" *ngIf="filter.id === 'expiring' && expiringCount > 0">{{ expiringCount }} lô</span>
            </button>
          </div>
          <div class="inventory-results" *ngIf="visibleInventoryState === 'ready'">
            <span role="status">{{ filtered.length }} kết quả</span>
            <button type="button" class="inventory-link" *ngIf="activeTab !== 'all' || searchQuery" (click)="clearFilters()">Xóa lọc</button>
          </div>
        </div>

        <ng-container *ngIf="visibleInventoryState === 'ready'; else inventoryStatus">
          <table class="table compact-table inventory-table" *ngIf="filtered.length > 0; else empty">
            <thead>
              <tr><th scope="col">Thuốc</th><th scope="col">Có thể bán</th><th scope="col">Giá bán</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let p of filtered; trackBy: trackId">
                <td class="inventory-name">
                  <div class="product-name">{{ p.name }}</div>
                  <div class="product-meta" *ngIf="p.category || p.activeIngredient">{{ p.category }}<span *ngIf="p.category && p.activeIngredient"> · </span>{{ p.activeIngredient }}</div>
                  <details class="row-details">
                    <summary>Chi tiết thuốc<span class="sr-only"> {{ p.name }}</span></summary>
                    <dl>
                      <div><dt>Đơn vị</dt><dd>{{ p.unit }}</dd></div>
                      <div><dt>Giá nhập</dt><dd>{{ p.importPrice | number:'1.0-0' }}đ</dd></div>
                      <div *ngIf="p.dosageForm"><dt>Dạng bào chế</dt><dd>{{ p.dosageForm }}</dd></div>
                      <div *ngIf="p.strength"><dt>Hàm lượng</dt><dd>{{ p.strength }}</dd></div>
                      <div *ngIf="p.manufacturer"><dt>Nhà sản xuất</dt><dd>{{ p.manufacturer }}</dd></div>
                    </dl>
                  </details>
                </td>
                <td class="inventory-stock">
                  <span class="mobile-label">Có thể bán</span>
                  <strong class="numeric">{{ p.availableStock ?? p.totalStock }} {{ p.unit }}</strong>
                  <span class="product-meta stock-meta">Tồn thực tế {{ p.totalStock }} {{ p.unit }}</span>
                </td>
                <td class="inventory-price"><span class="mobile-label">Giá bán</span><strong class="numeric">{{ p.sellingPrice | number:'1.0-0' }}đ</strong></td>
                <td class="inventory-status">
                  <span class="inventory-badge is-danger" *ngIf="(p.availableStock ?? p.totalStock) === 0">Hết hàng khả dụng</span>
                  <span class="inventory-badge is-warn" *ngIf="isLowStock(p) && (p.availableStock ?? p.totalStock) > 0">Sắp hết</span>
                  <span class="inventory-badge is-warn" *ngIf="expiringProductIds.has(p.id)">Cận hạn</span>
                  <span class="inventory-badge" *ngIf="p.prescriptionRequired">Kê đơn</span>
                  <span class="product-meta" *ngIf="!p.prescriptionRequired && !isLowStock(p) && (p.availableStock ?? p.totalStock) > 0 && !expiringProductIds.has(p.id)">Có hàng</span>
                </td>
                <td class="inventory-actions">
                  <div class="inventory-row-actions">
                    <button type="button" (click)="openHistoryModal(p, $event)" class="btn btn-outline-primary">Lô &amp; Nhật ký<span class="sr-only"> · {{ p.name }}</span></button>
                    <button type="button" *ngIf="isAdmin()" (click)="openBatchModal(p)" class="btn btn-secondary">Nhập lô<span class="sr-only"> · {{ p.name }}</span></button>
                    <details class="row-menu" *ngIf="isAdmin()">
                      <summary [attr.aria-label]="'Thêm thao tác cho ' + p.name"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></summary>
                      <div class="row-menu-items">
                        <button type="button" class="inventory-link" (click)="openEditModal(p)">Sửa thuốc</button>
                        <button type="button" class="inventory-link text-danger" (click)="deleteProduct(p)">Xóa thuốc</button>
                      </div>
                    </details>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </ng-container>
        <ng-template #inventoryStatus>
          <div class="inventory-message" role="status" *ngIf="visibleInventoryState === 'loading'">Đang tải danh sách thuốc…</div>
          <div class="inventory-message" role="alert" *ngIf="visibleInventoryState === 'error'">
            Không thể tải danh sách thuốc. <button type="button" class="inventory-link" (click)="load()">Thử lại</button>
          </div>
        </ng-template>
        <ng-template #empty>
          <p class="inventory-message">Không tìm thấy thuốc phù hợp.</p>
        </ng-template>
      </section>
    </div>
    <!-- Modal: Add/Edit Product -->
    <div class="modal-backdrop" *ngIf="showProductModal">
      <div class="modal-card modal-wide">
        <div class="modal-header">
          <h3><i class="fa-solid fa-pills text-primary"></i> {{ getProductModalTitle() }}</h3>
          <button class="close-btn" (click)="showProductModal=false">&times;</button>
        </div>
        <form [formGroup]="productForm" (ngSubmit)="saveProduct()">
          <div class="modal-body">

            <!-- Section 1: Thông tin cơ bản -->
            <div class="form-section-title">Thông tin cơ bản</div>
            <div class="form-row">
              <div class="form-group col-2">
                <label class="form-label required">Tên thuốc</label>
                <input type="text" formControlName="name" class="form-control" placeholder="Ví dụ: Paracetamol 500mg"/>
              </div>
              <div class="form-group col-1">
                <label class="form-label required">Đơn vị tính</label>
                <input type="text" formControlName="unit" class="form-control" placeholder="Viên, Hộp, Vỉ..."/>
              </div>
            </div>

            <div class="form-row">
              <div class="form-group col-1">
                <label class="form-label">Nhóm thuốc</label>
                <select formControlName="category" class="form-control">
                  <option value="">-- Chọn nhóm --</option>
                  <option *ngFor="let c of categories" [value]="c">{{ c }}</option>
                </select>
              </div>
              <div class="form-group col-1">
                <label class="form-label">Dạng bào chế</label>
                <select formControlName="dosageForm" class="form-control">
                  <option value="">-- Chọn dạng --</option>
                  <option *ngFor="let d of dosageForms" [value]="d">{{ d }}</option>
                </select>
              </div>
              <div class="form-group col-1">
                <label class="form-label">Hàm lượng / Nồng độ</label>
                <input type="text" formControlName="strength" class="form-control" placeholder="500mg, 10mg/5ml..."/>
              </div>
            </div>

            <div class="form-row">
              <div class="form-group col-1">
                <label class="form-label">Hoạt chất chính</label>
                <input type="text" formControlName="activeIngredient" class="form-control" placeholder="Acetaminophen, Amoxicillin..."/>
              </div>
              <div class="form-group col-1">
                <label class="form-label">Hãng sản xuất</label>
                <input type="text" formControlName="manufacturer" class="form-control" placeholder="Sanofi, Stada, DHG..."/>
              </div>
            </div>

            <!-- Section 2: Giá & Kho -->
            <div class="form-section-title">Giá & Tồn kho</div>
            <div class="form-row">
              <div class="form-group col-1">
                <label class="form-label required">Giá nhập (VND)</label>
                <input type="number" formControlName="importPrice" class="form-control mono" min="0"/>
              </div>
              <div class="form-group col-1">
                <label class="form-label required">Giá bán (VND)</label>
                <input type="number" formControlName="sellingPrice" class="form-control mono" min="0"/>
              </div>
              <div class="form-group col-1">
                <label class="form-label">Tồn kho tối thiểu</label>
                <input type="number" formControlName="minStockLevel" class="form-control mono" min="0"/>
              </div>
            </div>

            <!-- Section 2.5: Quy đổi đơn vị động -->
            <div class="form-section-title">Quy đổi đơn vị (Động)</div>
            <div class="conversions-container card" style="padding: 1rem; border: 1px dashed var(--border-color); background: rgba(0,0,0,0.1); margin-bottom: 1rem;">
              <table class="table-conversions" style="width:100%; border-collapse:collapse;">
                <thead>
                  <tr>
                    <th style="text-align:left; font-size:.78rem; color:var(--text-secondary); padding:.4rem; border-bottom:1px solid var(--border-color);">Đơn vị quy đổi</th>
                    <th style="text-align:center; font-size:.78rem; color:var(--text-secondary); padding:.4rem; border-bottom:1px solid var(--border-color);">Giá trị quy đổi</th>
                    <th style="text-align:right; font-size:.78rem; color:var(--text-secondary); padding:.4rem; border-bottom:1px solid var(--border-color);">Giá bán quy đổi</th>
                    <th style="text-align:center; width:50px; font-size:.78rem; color:var(--text-secondary); padding:.4rem; border-bottom:1px solid var(--border-color);">Xoá</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let uc of unitConversions; let idx = index">
                    <td style="padding:.4rem; border-bottom:1px solid var(--border-color);">
                      <input type="text" [(ngModel)]="uc.unitName" [ngModelOptions]="{standalone: true}" class="form-control form-control-xs" placeholder="Ví dụ: Vỉ, Hộp" style="width:100%;"/>
                    </td>
                    <td style="padding:.4rem; border-bottom:1px solid var(--border-color);">
                      <div class="input-conversion-group" style="display:flex; align-items:center; justify-content:center; gap:.25rem;">
                        <span style="font-size:.8rem; color:var(--text-secondary)">1 {{ uc.unitName || 'đơn vị' }} =</span>
                        <input type="number" [(ngModel)]="uc.conversionValue" [ngModelOptions]="{standalone: true}" class="form-control form-control-xs mono text-center" min="1" style="width:65px;"/>
                        <span style="font-size:.8rem; color:var(--text-secondary)">{{ productForm.get('unit')?.value || 'Viên' }}</span>
                      </div>
                    </td>
                    <td style="padding:.4rem; border-bottom:1px solid var(--border-color);">
                      <input type="number" [(ngModel)]="uc.sellingPrice" [ngModelOptions]="{standalone: true}" class="form-control form-control-xs mono text-right" min="0" placeholder="0" style="width:100%;"/>
                    </td>
                    <td style="text-align:center; padding:.4rem; border-bottom:1px solid var(--border-color);">
                      <button type="button" (click)="removeConversion(idx)" class="btn btn-outline-danger btn-xs btn-icon" style="border-radius:4px; padding:.2rem .4rem; display:inline-flex; align-items:center; justify-content:center;">
                        <i class="fa-solid fa-trash-can"></i>
                      </button>
                    </td>
                  </tr>
                  <tr *ngIf="unitConversions.length === 0">
                    <td colspan="4" style="text-align:center; color:var(--text-secondary); font-size:.8rem; padding:1rem 0;">
                      Chưa cấu hình đơn vị quy đổi động. Hệ thống sẽ bán mặc định theo đơn vị cơ bản: <strong>{{ productForm.get('unit')?.value || 'đơn vị cơ bản' }}</strong>.
                    </td>
                  </tr>
                </tbody>
              </table>
              <button type="button" (click)="addConversion()" class="btn btn-outline-primary btn-xs mt-2" style="display:inline-flex; align-items:center; gap:.25rem; font-size:.8rem; padding:.25rem .5rem;">
                <i class="fa-solid fa-plus-circle"></i> Thêm đơn vị quy đổi
              </button>
            </div>

            <!-- Section 3: Thông tin bổ sung -->
            <div class="form-section-title">Thông tin bổ sung</div>
            <div class="form-row">
              <div class="form-group col-2">
                <label class="form-label">Điều kiện bảo quản</label>
                <input type="text" formControlName="storageConditions" class="form-control"
                       placeholder="Bảo quản nơi khô ráo, dưới 30°C, tránh ánh sáng..."/>
              </div>
              <div class="form-group col-1 checkbox-group">
                <label class="form-label">Thuốc kê đơn (Rx)</label>
                <label class="checkbox-label">
                  <input type="checkbox" formControlName="prescriptionRequired"/>
                  <span>Yêu cầu đơn bác sĩ</span>
                </label>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">Mô tả / Chỉ định / Chống chỉ định</label>
              <textarea formControlName="description" class="form-control" rows="5"
                        placeholder="Nhập mô tả thuốc, chỉ định điều trị, chống chỉ định, tác dụng phụ, liều dùng...">
              </textarea>
              <small class="form-hint">Hỗ trợ nhập văn bản đa dòng. Tổng số ký tự: {{ productForm.get('description')?.value?.length || 0 }}</small>
            </div>

            <div class="alert alert-danger" *ngIf="modalError">{{ modalError }}</div>
          </div>
          <div class="modal-footer">
            <button type="button" (click)="showProductModal=false" class="btn btn-secondary">Hủy</button>
            <button type="submit" class="btn btn-primary" [disabled]="productForm.invalid || saving">
              <i class="fa-solid fa-spinner fa-spin" *ngIf="saving"></i>
              {{ getProductSaveLabel() }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- Modal: Add Batch -->
    <div class="modal-backdrop" *ngIf="showBatchModal">
      <div class="modal-card">
        <div class="modal-header">
          <h3><i class="fa-solid fa-truck-ramp-box text-success"></i> Nhập lô hàng</h3>
          <button class="close-btn" (click)="showBatchModal=false">&times;</button>
        </div>
        <form [formGroup]="batchForm" (ngSubmit)="saveBatch()">
          <div class="modal-body">
            <div class="batch-product-info">
              <i class="fa-solid fa-pills"></i>
              <span>{{ selectedProduct?.name }}</span>
            </div>
            <div class="form-group">
              <label class="form-label required">Số lô (Batch Number)</label>
              <input type="text" formControlName="batchNumber" class="form-control" placeholder="LOT-2026-A"/>
            </div>
            <div class="form-row" style="grid-template-columns: 1.2fr 1fr 1fr; gap: 0.75rem;">
              <div class="form-group">
                <label class="form-label required">Hạn sử dụng</label>
                <input type="date" formControlName="expirationDate" class="form-control"/>
              </div>
              <div class="form-group">
                <label class="form-label required">Đơn vị nhập</label>
                <select 
                  [(ngModel)]="selectedImportUnit" 
                  [ngModelOptions]="{standalone: true}" 
                  class="form-control"
                  style="background: var(--bg-surface); border: 1px solid var(--border-color); border-radius: 6px; color: var(--text-primary);"
                >
                  <option [value]="selectedProduct?.unit">{{ selectedProduct?.unit }} (Cơ bản)</option>
                  <option *ngFor="let uc of selectedProduct?.unitConversions" [value]="uc.unitName">
                    {{ uc.unitName }}
                  </option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label required">Số lượng</label>
                <input type="number" formControlName="quantity" class="form-control mono" min="1"/>
              </div>
            </div>
            
            <div class="form-hint" *ngIf="selectedProduct && selectedImportUnit !== selectedProduct.unit" style="margin-top: -0.5rem; margin-bottom: 1rem; color: var(--primary); font-weight: 600; display: flex; align-items: center; gap: 0.35rem;">
              <i class="fa-solid fa-calculator text-primary"></i> Quy đổi tồn kho: 
              {{ batchForm.get('quantity')?.value || 0 }} {{ selectedImportUnit }} 
              = {{ (batchForm.get('quantity')?.value || 0) * getImportConversionFactor() }} {{ selectedProduct.unit }}
            </div>
            <div class="form-group">
              <label class="form-label">Giá nhập lô này (VND) <small>tuỳ chọn</small></label>
              <input type="number" formControlName="importPrice" class="form-control mono" min="0"
                     [placeholder]="'Mặc định: ' + (selectedProduct?.importPrice | number:'1.0-0') + 'đ'"/>
            </div>
            <div class="alert alert-danger" *ngIf="modalError">{{ modalError }}</div>
          </div>
          <div class="modal-footer">
            <button type="button" (click)="showBatchModal=false" class="btn btn-secondary">Hủy</button>
            <button type="submit" class="btn btn-success" [disabled]="batchForm.invalid || saving">
              <i class="fa-solid fa-spinner fa-spin" *ngIf="saving"></i>
              {{ getBatchSaveLabel() }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <dialog #historyDialog class="inventory-dialog" aria-labelledby="inventory-dialog-title" (cancel)="cancelHistory($event)" (close)="restoreHistoryFocus()">
      <header class="inventory-dialog-header">
        <div>
          <p class="product-meta">Quản lý lô</p>
          <h3 id="inventory-dialog-title">{{ selectedProduct?.name }}</h3>
        </div>
        <button type="button" class="close-btn" aria-label="Đóng quản lý lô" (click)="closeHistory()" [disabled]="batchEditSaving" autofocus>&times;</button>
      </header>
      <div class="inventory-history-tabs" role="group" aria-label="Nội dung quản lý lô">
        <button *ngFor="let tab of historyTabs" type="button" class="inventory-filter" [class.active]="activeHistoryTab === tab.id"
                [attr.aria-pressed]="activeHistoryTab === tab.id" (click)="activeHistoryTab = tab.id">{{ tab.label }}</button>
      </div>
      <div class="inventory-dialog-body">
        <ng-template #loadHistoryStatus let-state let-retry="retry">
          <p class="inventory-message" role="status" *ngIf="state === 'loading'">Đang tải…</p>
          <p class="inventory-message" role="alert" *ngIf="state === 'error'">
            Không thể tải dữ liệu. <button type="button" class="inventory-link" (click)="retry()">Thử lại</button>
          </p>
        </ng-template>

        <ng-container *ngIf="activeHistoryTab === 'batches'">
          <ng-container *ngIf="historyState.batches === 'ready'; else batchesStatus">
            <table class="table compact-table lot-table" *ngIf="batchesList.length > 0; else emptyBatches">
              <thead>
                <tr><th scope="col">Số lô</th><th scope="col">Hạn dùng</th><th scope="col">Tồn kho</th><th scope="col" *ngIf="isAdmin()">Thao tác</th></tr>
              </thead>
              <tbody *ngFor="let b of batchesList; trackBy: trackId">
                <tr class="lot-row">
                  <td class="lot-number">
                    <button type="button" class="inventory-link lot-toggle" (click)="toggleStockHistory(b)" [attr.aria-expanded]="stockHistoryBatchId === b.id">
                      <i class="fa-solid" [class.fa-chevron-right]="stockHistoryBatchId !== b.id" [class.fa-chevron-down]="stockHistoryBatchId === b.id" aria-hidden="true"></i>
                      <span>{{ b.batchNumber }}</span><span class="sr-only"> · Biến động kho</span>
                    </button>
                    <span *ngIf="batchSaved?.id === b.id" class="lot-saved" role="status">{{ batchSaved?.message }}</span>
                  </td>
                  <td class="lot-expiry">
                    <span class="mobile-label">Hạn dùng</span>
                    <span class="numeric">{{ b.expirationDate | date:'dd/MM/yyyy' }}</span>
                    <span *ngIf="isExpired(b.expirationDate)" class="inventory-badge is-danger">Hết hạn</span>
                  </td>
                  <td class="lot-quantity"><span class="mobile-label">Tồn kho</span><strong class="numeric">{{ b.currentQuantity }} {{ selectedProduct?.unit }}</strong></td>
                  <td class="lot-actions" *ngIf="isAdmin()">
                    <div class="inventory-row-actions">
                      <button type="button" (click)="startRenameBatch(b, $event)" [disabled]="batchEditSaving" class="btn btn-outline-primary">Sửa số lô<span class="sr-only"> {{ b.batchNumber }}</span></button>
                      <details class="row-menu">
                        <summary [attr.aria-label]="'Thêm thao tác cho lô ' + b.batchNumber"><i class="fa-solid fa-ellipsis" aria-hidden="true"></i></summary>
                        <div class="row-menu-items">
                          <button type="button" class="inventory-link" [disabled]="batchEditSaving" (click)="startEditBatch(b, $event)">Điều chỉnh tồn</button>
                        </div>
                      </details>
                    </div>
                  </td>
                </tr>
                <tr *ngIf="editingBatchId === b.id" class="lot-detail">
                  <td [attr.colspan]="lotColumnCount">
                    <form class="batch-editor" (ngSubmit)="saveEditBatch(b)">
                      <ng-container *ngIf="batchEditMode === 'number'">
                        <label for="inventory-batch-number">Số lô mới</label>
                        <input id="inventory-batch-number" name="batchNumber" [(ngModel)]="editBatchNumber" [disabled]="batchEditSaving"
                               maxlength="100" class="form-control" aria-describedby="inventory-batch-old" />
                        <small id="inventory-batch-old" class="form-hint">Số lô cũ: {{ b.batchNumber }}. Giữ nguyên tồn kho và hạn dùng.</small>
                      </ng-container>
                      <ng-container *ngIf="batchEditMode === 'stock'">
                        <label for="inventory-batch-quantity">Số lượng thực tế</label>
                        <input id="inventory-batch-quantity" name="quantity" type="number" [(ngModel)]="editCurrentQuantity" [disabled]="batchEditSaving" min="0" class="form-control" />
                        <label for="inventory-batch-reason">Lý do điều chỉnh</label>
                        <input id="inventory-batch-reason" name="reason" [(ngModel)]="adjustmentReason" [disabled]="batchEditSaving" maxlength="500" class="form-control" />
                      </ng-container>
                      <p class="text-danger" role="alert" *ngIf="batchEditError">{{ batchEditError }}</p>
                      <div class="inventory-row-actions">
                        <button type="submit" [disabled]="batchEditSaving" class="btn btn-primary"><span *ngIf="!batchEditSaving">Lưu</span><span *ngIf="batchEditSaving">Đang lưu…</span></button>
                        <button type="button" (click)="cancelEditBatch()" [disabled]="batchEditSaving" class="btn btn-secondary">Hủy</button>
                      </div>
                    </form>
                  </td>
                </tr>
                <tr *ngIf="stockHistoryBatchId === b.id" class="lot-detail">
                  <td [attr.colspan]="lotColumnCount">
                    <section class="stock-history-panel" [attr.aria-label]="'Biến động lô ' + b.batchNumber">
                      <h4>Biến động kho</h4>
                      <p class="inventory-message" role="status" *ngIf="stockHistoryState === 'loading'">Đang tải biến động…</p>
                      <p class="inventory-message" role="alert" *ngIf="stockHistoryState === 'error'">Không thể tải biến động. <button type="button" class="inventory-link" (click)="showStockHistory(b)">Thử lại</button></p>
                      <ng-container *ngIf="stockHistoryState === 'ready'">
                        <p *ngIf="stockHistory.length === 0">Chưa có biến động được ghi nhận.</p>
                        <div *ngFor="let movement of stockHistory" class="stock-history-row">
                          <time>{{ movement.createdAt | date:'dd/MM/yyyy HH:mm' }}</time>
                          <strong [class.text-danger]="movement.quantity < 0"><span *ngIf="movement.quantity > 0">+</span>{{ movement.quantity }} {{ selectedProduct?.unit }}</strong>
                          <span class="product-meta">{{ movement.reference }}</span>
                          <span>{{ movement.reason }}</span>
                        </div>
                      </ng-container>
                    </section>
                  </td>
                </tr>
              </tbody>
            </table>
            <ng-template #emptyBatches><p class="inventory-message">Thuốc này chưa có lô hàng.</p></ng-template>
          </ng-container>
          <ng-template #batchesStatus>
            <ng-container *ngTemplateOutlet="loadHistoryStatus; context: { $implicit: historyState.batches, retry: retryHistory }"></ng-container>
          </ng-template>
        </ng-container>
          <!-- TAB 2: Sales History -->
          <div *ngIf="activeHistoryTab === 'sales'">
            <ng-container *ngIf="historyState.sales === 'ready'; else salesStatus"><div class="history-scroll" *ngIf="historyList.length > 0; else emptyHistory" tabindex="0" aria-label="Bảng lịch sử đơn hàng">
              <table class="table" style="font-size: 0.88rem;">
                <thead>
                  <tr>
                    <th>Mã hóa đơn</th>
                    <th>Ngày bán</th>
                    <th>Nhân viên</th>
                    <th>Khách hàng</th>
                    <th>Số lô</th>
                    <th class="text-center">Số lượng</th>
                    <th class="text-right">Đơn giá</th>
                    <th class="text-right">Thành tiền</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let h of historyList">
                    <td class="mono fw600 text-primary">{{ h.orderCode }}</td>
                    <td>{{ h.saleDate | date:'dd/MM/yyyy HH:mm' }}</td>
                    <td>{{ h.staffName }}</td>
                    <td>{{ h.customerName }}</td>
                    <td class="mono">{{ h.batchNumber }}</td>
                    <td class="text-center mono fw600">
                      {{ h.quantity }} {{ h.soldUnit || selectedProduct?.unit }}
                      <span *ngIf="h.conversionValue && h.conversionValue > 1" class="text-secondary small" style="display: block; font-size: 0.72rem;">
                        (quy đổi x{{ h.conversionValue }} {{ selectedProduct?.unit }})
                      </span>
                    </td>
                    <td class="text-right mono">{{ h.unitPrice | number:'1.0-0' }}đ</td>
                    <td class="text-right mono fw600 text-success">{{ h.subtotal | number:'1.0-0' }}đ</td>
                  </tr>
                </tbody>
              </table>
            </div>
            </ng-container>
            <ng-template #salesStatus>
              <ng-container *ngTemplateOutlet="loadHistoryStatus; context: { $implicit: historyState.sales, retry: retryHistory }"></ng-container>
            </ng-template>
            <ng-template #emptyHistory>
              <p class="inventory-message">Thuốc này chưa có giao dịch bán hàng.</p>
            </ng-template>
          </div>

          <!-- TAB 3: Modification History (Audit Log) -->
          <div *ngIf="activeHistoryTab === 'modifications'">
            <ng-container *ngIf="historyState.modifications === 'ready'; else auditStatus"><div class="history-scroll" *ngIf="auditLogsList.length > 0; else emptyAudit" tabindex="0" aria-label="Bảng nhật ký sửa đổi">
              <table class="table" style="font-size: 0.88rem;">
                <thead>
                  <tr>
                    <th>Ngày thực hiện</th>
                    <th>Người thực hiện</th>
                    <th>Hành động</th>
                    <th>Chi tiết thay đổi</th>
                  </tr>
                </thead>
                <tbody>
                  <tr *ngFor="let log of auditLogsList">
                    <td class="font-mono text-secondary" style="white-space: nowrap;">{{ log.changedAt | date:'dd/MM/yyyy HH:mm:ss' }}</td>
                    <td class="font-semibold">{{ log.changedBy }}</td>
                    <td>
                      <span class="inventory-badge" [class.is-danger]="log.action === 'Xóa'">{{ log.action }}</span>
                    </td>
                    <td>{{ log.details }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            </ng-container>
            <ng-template #auditStatus>
              <ng-container *ngTemplateOutlet="loadHistoryStatus; context: { $implicit: historyState.modifications, retry: retryHistory }"></ng-container>
            </ng-template>
            <ng-template #emptyAudit>
              <p class="inventory-message">Thuốc này chưa có thay đổi nào được ghi lại.</p>
            </ng-template>
          </div>
        </div>
    </dialog>

    <!-- Export Report Modal -->
    <div class="modal-backdrop" *ngIf="showReportModal">
      <div class="modal-card" style="max-width: 450px;">
        <div class="modal-header">
          <h3><i class="fa-solid fa-file-invoice"></i> Xuất Báo Cáo Thuốc Dịch Vụ</h3>
          <button type="button" class="close-btn" (click)="showReportModal = false">&times;</button>
        </div>
        <div class="modal-body" style="padding: 1.5rem; display: flex; flex-direction: column; gap: 1.25rem;">
          <div class="form-group">
            <label class="required" style="font-weight: 600; display: block; margin-bottom: 0.5rem;">Từ ngày</label>
            <input type="date" [(ngModel)]="reportStartDate" [disabled]="isExportingReport" class="form-control" />
          </div>
          <div class="form-group">
            <label class="required" style="font-weight: 600; display: block; margin-bottom: 0.5rem;">Đến ngày</label>
            <input type="date" [(ngModel)]="reportEndDate" [disabled]="isExportingReport" class="form-control" />
          </div>
          <div class="form-group">
            <label style="font-weight: 600; display: block; margin-bottom: 0.5rem;">Định dạng xuất báo cáo</label>
            <div style="display: flex; gap: 1rem;">
              <label style="display: flex; align-items: center; gap: 0.35rem; cursor: pointer; color: var(--text-primary);">
                <input type="radio" name="reportFormat" value="pdf" [(ngModel)]="reportFormat" [disabled]="isExportingReport" />
                <span>PDF (Xem & In báo cáo)</span>
              </label>
              <label style="display: flex; align-items: center; gap: 0.35rem; cursor: pointer; color: var(--text-primary);">
                <input type="radio" name="reportFormat" value="xlsx" [(ngModel)]="reportFormat" [disabled]="isExportingReport" />
                <span>Excel (.xlsx)</span>
              </label>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" (click)="showReportModal = false" class="btn btn-secondary">Đóng</button>
          <button type="button" (click)="generateReportData()" [disabled]="isExportingReport" class="btn btn-primary">
            <span *ngIf="!isExportingReport"><i class="fa-solid fa-download"></i> Xuất báo cáo</span>
            <span *ngIf="isExportingReport" role="status">Đang tạo báo cáo...</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Hidden Printable Report (A4 Landscape/Portrait Style) -->
    <div id="print-section" *ngIf="showPrintReport">
      <div style="font-family: 'Times New Roman', Times, serif; color: #000; padding: 10px; background: #fff; font-size: 12px; width: 100%;">
        <!-- Top Section -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 10px;">
          <tr>
            <td style="width: 50%; vertical-align: top; font-size: 13px;">
              <div style="font-weight: bold; text-transform: uppercase;">TRẠM Y TẾ PHƯỜNG PHÚC LỢI</div>
              <div style="font-weight: bold;">Bộ phận KCB</div>
            </td>
            <td style="width: 50%; text-align: right; vertical-align: top; font-size: 12px;">
              <i>Mẫu báo cáo thuốc dịch vụ</i>
            </td>
          </tr>
        </table>

        <!-- Report Title -->
        <div style="text-align: center; margin-bottom: 20px;">
          <h2 style="margin: 0; font-size: 16px; font-weight: bold; text-transform: uppercase;">
            BÁO CÁO THUỐC DỊCH VỤ ĐIỂM SÀI ĐỒNG
          </h2>
          <p style="margin: 5px 0 0 0; font-size: 13px; font-style: italic;">
            Từ ngày: {{ formatDateVietnamese(reportStartDate) }} - Đến ngày: {{ formatDateVietnamese(reportEndDate) }}
          </p>
        </div>

        <p style="font-size:11px;">Nhập gồm nhập hàng, hoàn kho và điều chỉnh tăng; xuất gồm bán hàng và điều chỉnh giảm.</p>
        <p *ngIf="stockCoverage" style="font-size:11px;">Sổ kho được ghi nhận từ {{ stockCoverage | date:'dd/MM/yyyy HH:mm' }}; số dư chuyển đổi cần đối chiếu kiểm kê.</p>
        <p *ngIf="legacyReportNote" style="font-size:11px; font-weight:bold;">{{ legacyReportNote }}</p>
        <!-- Report Table -->
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 11px;">
          <thead>
            <tr style="background-color: #f2f2f2;">
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">STT</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: left;">Tên thuốc - hàm lượng</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">Số lô</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">Hạn sử dụng</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">ĐVT</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: right;">Giá nhập</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: right;">Giá bán</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center; background-color: #fef08a;">Tồn</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center; background-color: #fef08a;">Nhập</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center; background-color: #bbf7d0;">Xuất</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">Tồn</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: right;">Tiền nhập tháng</th>
              <th colspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">Thành tiền</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: right;">Lãi</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: right;">Tiền tồn</th>
              <th rowspan="2" style="border: 1px solid #000; padding: 4px; text-align: center;">Ghi chú</th>
            </tr>
            <tr style="background-color: #f2f2f2;">
              <th style="border: 1px solid #000; padding: 4px; text-align: right;">Thành tiền nhập</th>
              <th style="border: 1px solid #000; padding: 4px; text-align: right;">Thành tiền bán</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let item of reportItems">
              <td style="border: 1px solid #000; padding: 4px; text-align: center;">{{ item.stt }}</td>
              <td style="border: 1px solid #000; padding: 4px;">{{ item.name }}</td>
              <td class="report-batch-cell" style="border: 1px solid #000; padding: 4px; text-align: center;">{{ item.batchNumber }}</td>
              <td class="report-batch-cell" style="border: 1px solid #000; padding: 4px; text-align: center;">{{ item.expirationDate }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center;">{{ item.unit }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.importPrice | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.sellingPrice | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center; font-family: monospace; background-color: #fef08a;">{{ item.tonDau }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center; font-family: monospace; background-color: #fef08a;">{{ item.nhap }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center; font-family: monospace; background-color: #bbf7d0;">{{ item.xuat }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center; font-family: monospace;">{{ item.tonCuoi }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.tienNhapThang | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.thanhTienNhap | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.thanhTienBan | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.lai | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: right; font-family: monospace;">{{ item.tienTon | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 4px; text-align: center;"></td>
            </tr>
            <!-- Total Sum Row -->
            <tr style="font-weight: bold; background-color: #f9fafb;">
              <td colspan="5" style="border: 1px solid #000; padding: 6px; text-align: center;">Tổng cộng</td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
              <td style="border: 1px solid #000; padding: 6px; text-align: right; font-family: monospace;">{{ totalReportValues.importQtyPrice | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 6px; text-align: right; font-family: monospace;">{{ totalReportValues.importPriceSum | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 6px; text-align: right; font-family: monospace;">{{ totalReportValues.sellingPriceSum | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 6px; text-align: right; font-family: monospace;">{{ totalReportValues.profitSum | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 6px; text-align: right; font-family: monospace;">{{ totalReportValues.totalStockPrice | number:'1.0-0' }}</td>
              <td style="border: 1px solid #000; padding: 6px;"></td>
            </tr>
          </tbody>
        </table>

        <!-- Signatures -->
        <table style="width: 100%; border-collapse: collapse; margin-top: 30px; font-size: 13px;">
          <tr>
            <td style="width: 50%; text-align: center; vertical-align: top; height: 100px;">
              <div style="font-weight: bold;">Đại diện cơ sở</div>
              <div style="margin-top: 50px; font-weight: bold; text-decoration: underline;">Vũ Thị Hoàng Lan</div>
            </td>
            <td style="width: 50%; text-align: center; vertical-align: top; height: 100px;">
              <div style="font-weight: bold;">Người lập</div>
              <div style="margin-top: 50px; font-weight: bold; text-decoration: underline;">Nguyễn Thị Thuỷ</div>
            </td>
          </tr>
        </table>
      </div>
    </div>
  `,
  styles: [`
    .products-page { display: grid; gap: 1rem; min-width: 0; }
    .inventory-header-actions, .inventory-row-actions, .inventory-toolbar {
      display: flex;
      align-items: flex-start;
      flex-wrap: wrap;
      gap: .5rem;
    }
    .inventory-header-actions .btn, .inventory-row-actions .btn { min-height: 36px; padding: .35rem .65rem; font-size: .82rem; }
    .inventory-row-actions .btn-outline-primary { color: var(--text-primary); border-color: var(--primary); background: var(--primary-light); }
    .inventory-card { min-width: 0; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: 12px; }
    .inventory-tools { display: grid; gap: .65rem; padding: .85rem 1rem; }
    .inventory-toolbar { align-items: center; }
    .inventory-toolbar .search-box { min-width: 0; }
    .inventory-filters, .inventory-history-tabs { display: flex; gap: .35rem; flex-wrap: wrap; }
    .inventory-filter {
      min-height: 36px;
      padding: .3rem .65rem;
      border: 1px solid var(--border-color);
      border-radius: 7px;
      color: var(--text-secondary);
      background: transparent;
      font: inherit;
      font-size: .82rem;
      cursor: pointer;
    }
    .inventory-filter.active { border-color: var(--primary); color: var(--text-primary); background: var(--primary-light); font-weight: 700; }
    .inventory-filter:hover, .row-menu summary:hover { background: var(--bg-hover); }
    .inventory-results { display: flex; align-items: center; gap: .75rem; min-height: 28px; color: var(--text-secondary); font-size: .82rem; }
    .inventory-mobile-filter, .mobile-label { display: none; }
    .inventory-message { padding: .9rem 1rem; color: var(--text-secondary); margin: 0; }
    .inventory-link { color: var(--text-primary); background: none; border: 0; font: inherit; text-decoration: underline; text-underline-offset: .15em; cursor: pointer; }
    .inventory-link:disabled { opacity: .6; cursor: default; }
    .products-page :focus-visible, .inventory-dialog :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
    .compact-table { width: 100%; table-layout: fixed; margin: 0; }
    .compact-table > :is(tbody, thead) > tr > :is(th, td) { padding: .65rem .85rem; vertical-align: top; overflow-wrap: anywhere; }
    .compact-table thead th { background: var(--bg-surface); color: var(--text-secondary); text-align: left; text-transform: none; }
    .inventory-table th:nth-child(1) { width: 30%; }
    .inventory-table th:nth-child(2) { width: 17%; }
    .inventory-table th:nth-child(3) { width: 12%; }
    .inventory-table th:nth-child(4) { width: 15%; }
    .numeric { font-variant-numeric: tabular-nums; }
    .stock-meta { display: block; margin-top: .12rem; }
    .inventory-badge { display: inline-block; padding: .12rem .4rem; margin: 0 .2rem .2rem 0; border-radius: 5px; background: var(--bg-main); border: 1px solid var(--border-color); font-size: .76rem; }
    .inventory-badge.is-danger { border-color: var(--danger); }
    .inventory-badge.is-warn { border-color: var(--warning); }
    .row-details { margin-top: .2rem; font-size: .8rem; }
    .row-details summary { width: fit-content; cursor: pointer; color: var(--text-secondary); }
    .row-details dl { margin: .35rem 0 0; }
    .row-details dl div { display: flex; flex-wrap: wrap; gap: .1rem .4rem; }
    .row-details dt { color: var(--text-secondary); }
    .row-details dd { margin: 0; }
    .row-menu summary {
      display: grid;
      place-items: center;
      width: 36px;
      min-height: 36px;
      border: 1px solid var(--border-color);
      border-radius: 7px;
      cursor: pointer;
      list-style: none;
    }
    .row-menu summary::-webkit-details-marker { display: none; }
    .row-menu-items { display: grid; justify-items: start; gap: .25rem; margin-top: .3rem; font-size: .82rem; }
    .row-menu-items button { min-height: 34px; text-align: left; }
    .sr-only {
      position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
      clip-path: inset(50%); white-space: nowrap; border: 0;
    }
    .inventory-dialog {
      position: fixed;
      inset: 0;
      margin: auto;
      width: min(940px, calc(100% - 2rem));
      max-width: none;
      max-height: min(780px, calc(100dvh - 2rem));
      padding: 0;
      border: 1px solid var(--border-color);
      border-radius: 14px;
      color: var(--text-main);
      background: var(--bg-card);
      box-shadow: var(--shadow-lg);
    }
    .inventory-dialog[open] { display: flex; flex-direction: column; }
    .inventory-dialog::backdrop { background: rgba(0,0,0,.55); }
    .inventory-dialog-header { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; padding: 1rem 1.1rem .65rem; }
    .inventory-dialog-header h3 { margin: 0; font-size: 1.2rem; overflow-wrap: anywhere; }
    .inventory-dialog-header p { margin: 0 0 .15rem; }
    .inventory-dialog-header button { flex: 0 0 44px; min-height: 44px; }
    .inventory-history-tabs { padding: 0 1.1rem .65rem; border-bottom: 1px solid var(--border-color); }
    .inventory-dialog-body { min-height: 0; overflow: auto; }
    .history-scroll { overflow-x: auto; padding: 0 .5rem; }
    .history-scroll .table { min-width: 38rem; }
    .lot-table th:nth-child(1) { width: 31%; }
    .lot-table th:nth-child(2) { width: 23%; }
    .lot-table th:nth-child(3) { width: 16%; }
    .lot-toggle { display: inline-flex; align-items: baseline; gap: .45rem; padding: .2rem 0; text-align: left; font-weight: 700; min-height: 36px; overflow-wrap: anywhere; }
    .lot-expiry .inventory-badge { display: table; }
    .lot-detail { background: var(--bg-main); }
    .batch-editor { display: grid; gap: .5rem; max-width: 26rem; padding: .35rem 0; }
    .batch-editor label { font-size: .86rem; font-weight: 600; }
    .batch-editor p { margin: 0; }
    .lot-saved { display: block; font-size: .78rem; color: var(--text-secondary); }
    .stock-history-panel h4 { font-size: .9rem; margin: 0 0 .4rem; }
    .stock-history-panel p { margin: 0; }
    .stock-history-row { display: grid; grid-template-columns: minmax(8rem, 1fr) minmax(5rem, .5fr) 1fr 1.5fr; gap: .45rem; padding: .45rem 0; border-bottom: 1px solid var(--border-color); }

    @media (max-width: 760px) {
      .products-page .page-header { align-items: flex-start !important; }
      .products-page .page-header .btn { width: auto !important; }
      .inventory-filters { display: none; }
      .inventory-toolbar { display: grid; grid-template-columns: minmax(0, 1fr); }
      .inventory-mobile-filter { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: .55rem; font-size: .82rem; }
      .mobile-label { display: block; color: var(--text-secondary); font-size: .76rem; }
      .compact-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .compact-table, .compact-table tbody, .compact-table .lot-detail, .compact-table .lot-detail td { display: block; width: 100%; }
      .compact-table > tbody > tr:not(.lot-detail) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: .5rem .85rem; padding: .75rem; border-bottom: 1px solid var(--border-color); }
      .compact-table > tbody > tr > td { padding: 0; border: 0; }
      .compact-table .lot-detail td { padding: .6rem .75rem; }
      .inventory-name, .inventory-status, .inventory-actions { grid-column: 1 / -1; }
      .lot-number { grid-area: 1 / 1; }
      .lot-actions { grid-area: 1 / 2; justify-self: end; }
      .inventory-status:empty { display: none; }
      .inventory-row-actions .btn, .inventory-filter, .lot-toggle, .row-menu summary { min-height: 44px; }
      .row-menu summary { width: 44px; }
      .inventory-dialog { width: calc(100% - 1rem); max-height: calc(100dvh - 1rem); }
      .inventory-dialog-header, .inventory-history-tabs { padding-left: .75rem; padding-right: .75rem; }
      .stock-history-row { grid-template-columns: 1fr 1fr; }
    }
    #print-section * { color:#000 !important; }
    #print-section th, #print-section td { font-size:inherit; }
    #print-section th { background-color:#f2f2f2; }
    .report-batch-cell { min-width:66px; white-space:pre-line; overflow-wrap:anywhere; vertical-align:top; }
    @media print {
      #print-section { page:medicine-report; }
      @page medicine-report { size:A4 landscape; margin:10mm; }
    }
    .page-header { display:flex; align-items:flex-start; justify-content:space-between; }
    .page-header h2 { font-size:1.35rem; font-weight:700; display:flex; align-items:center; gap:.5rem; margin:0; }
    .subtitle { color:var(--text-secondary); font-size:.85rem; margin-top:.25rem; }
    .badge { font-size:.7rem; background:var(--bg-main); color:var(--text-secondary); padding:.1rem .4rem; border-radius:20px; font-weight:700; }
    .search-box { position:relative; flex:1; max-width:420px; }
    .search-box i { position:absolute; left:1rem; top:50%; transform:translateY(-50%); color:var(--text-secondary); }
    .search-box .form-control { padding-left:2.5rem; width:100%; }
    .product-name { font-weight:600; font-size:.93rem; }
    .product-meta { color:var(--text-secondary); font-size:.8rem; }
    .small { font-size:.78rem; }
    .mono { font-family:monospace; }
    .fw600 { font-weight:600; }
    .btn-xs { padding:.22rem .55rem; font-size:.75rem; }
    .modal-backdrop { position:fixed; inset:0; background:rgba(0,0,0,.65); backdrop-filter:blur(4px); display:flex; align-items:center; justify-content:center; z-index:1000; padding:1.5rem; }
    .modal-card { background:var(--bg-card); border:1px solid var(--border-color); border-radius:14px; width:100%; max-width:700px; box-shadow:var(--shadow-lg); animation:fadeIn .2s ease; }
    .modal-wide { max-width:1050px; }
    @keyframes fadeIn { from{transform:scale(.96);opacity:0} to{transform:scale(1);opacity:1} }
    .modal-header { padding:1.25rem 1.5rem; border-bottom:1px solid var(--border-color); display:flex; align-items:center; justify-content:space-between; }
    .modal-header h3 { font-size:1.1rem; font-weight:700; display:flex; align-items:center; gap:.5rem; margin:0; }
    .close-btn { background:none; border:none; color:var(--text-secondary); font-size:1.5rem; cursor:pointer; }
    .modal-body { padding:1.5rem; display:flex; flex-direction:column; gap:1rem; max-height:75vh; overflow-y:auto; }
    .modal-footer { padding:1rem 1.5rem; border-top:1px solid var(--border-color); display:flex; justify-content:flex-end; gap:.75rem; background:var(--bg-main); }
    .form-section-title { font-size:.75rem; font-weight:700; text-transform:uppercase; letter-spacing:.08em; color:var(--text-secondary); padding-bottom:.4rem; border-bottom:1px solid var(--border-color); margin-top:.25rem; }
    .form-row { display:grid; gap:1rem; }
    .col-1 { grid-template-columns:1fr; }
    .form-row { grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); }
    .col-2 { grid-column:span 2; }
    label.required::after { content:'*'; color:#ef4444; margin-left:.2rem; }
    textarea.form-control { resize:vertical; min-height:100px; font-family:inherit; line-height:1.6; }
    .form-hint { color:var(--text-secondary); font-size:.78rem; margin-top:.25rem; }
    .checkbox-group { display:flex; flex-direction:column; justify-content:flex-end; }
    .checkbox-label { display:flex; align-items:center; gap:.5rem; cursor:pointer; padding:.6rem; border:1px solid var(--border-color); border-radius:8px; background:var(--bg-main); }
    .checkbox-label input[type=checkbox] { width:16px; height:16px; accent-color:var(--primary); cursor:pointer; }
    .batch-product-info { display:flex; align-items:center; gap:.6rem; padding:.75rem 1rem; background:var(--primary-light); border:1px solid var(--primary); border-radius:8px; color:var(--primary); font-weight:600; font-size:.9rem; }
    .table-conversions { width:100%; border-collapse:collapse; margin-top:.5rem; }
    .table-conversions th { font-size:.78rem; text-transform:uppercase; letter-spacing:.03em; color:var(--text-secondary); padding:.5rem; border-bottom:1px solid var(--border-color); }
    .table-conversions td { padding:.5rem; vertical-align:middle; border-bottom:1px solid var(--border-color); }
    .form-control-xs { padding:.25rem .5rem; font-size:.82rem; border-radius:6px; background:var(--bg-surface); border:1px solid var(--border-color); color:var(--text-primary); }
    .input-conversion-group { display:flex; align-items:center; gap:.35rem; font-size:.82rem; color:var(--text-secondary); }
    .input-conversion-group input { text-align:center; }
    .mt-2 { margin-top:.5rem; }
    .btn-icon { width:32px; height:32px; display:flex; align-items:center; justify-content:center; padding:0; border-radius:50%; }
  `]
})
export class ProductsComponent implements OnInit, OnDestroy {
  @ViewChild('historyDialog') private historyDialog!: ElementRef<HTMLDialogElement>;
  private historyTrigger: HTMLElement | null = null;
  private editTrigger: HTMLElement | null = null;
  private historyRequests: Partial<Record<HistoryTab, Subscription>> = {};
  private stockHistoryRequest?: Subscription;

  readonly filters = [
    { id: 'all', label: 'Tất cả' },
    { id: 'outOfStock', label: 'Hết hàng khả dụng' },
    { id: 'lowStock', label: 'Sắp hết' },
    { id: 'expiring', label: 'Cận hạn' },
    { id: 'rx', label: 'Kê đơn' }
  ];
  readonly historyTabs: { id: HistoryTab; label: string }[] = [
    { id: 'batches', label: 'Lô hàng' },
    { id: 'sales', label: 'Đơn hàng' },
    { id: 'modifications', label: 'Nhật ký' }
  ];
  private inventoryState: LoadState = 'loading';
  private alertsState: LoadState = 'loading';
  expiringProductIds = new Set<string>();
  products: ProductDto[] = [];
  filtered: ProductDto[] = [];
  searchQuery = '';
  activeTab = 'all';
  lowStockCount = 0;
  expiringCount = 0;
  totalStock = 0;
  unitConversions: any[] = [];
  selectedImportUnit: string = '';

  // Report fields
  showReportModal = false;
  showPrintReport = false;
  reportStartDate = '';
  reportEndDate = '';
  reportFormat: 'xlsx' | 'pdf' = 'xlsx';
  isExportingReport = false;
  reportItems: MedicineReportRow[] = [];
  totalReportValues: { importQtyPrice: number | null; importPriceSum: number; sellingPriceSum: number; profitSum: number; totalStockPrice: number | null } = {
    importQtyPrice: 0,
    importPriceSum: 0,
    sellingPriceSum: 0,
    profitSum: 0,
    totalStockPrice: 0
  };

  showProductModal = false;
  showBatchModal = false;
  editMode = false;
  selectedProductId: string | null = null;
  selectedProduct: ProductDto | null = null;
  saving = false;
  modalError: string | null = null;
  historyList: any[] = [];
  activeHistoryTab: HistoryTab = 'batches';
  historyState: Record<HistoryTab, LoadState> = { batches: 'loading', sales: 'loading', modifications: 'loading' };
  auditLogsList: any[] = [];
  batchesList: BatchDto[] = [];
  editingBatchId: string | null = null;
  batchEditMode: 'stock' | 'number' = 'stock';
  editBatchNumber = '';
  editCurrentQuantity = 0;
  adjustmentReason = '';
  batchEditError = '';
  batchEditSaving = false;
  batchSaved: { id: string; message: string } | null = null;
  stockHistory: StockMovementDto[] = [];
  stockHistoryBatchId: string | null = null;
  stockHistoryState: LoadState = 'loading';
  stockCoverage = '';
  legacyReportNote = '';
  private receiptRequestId = '';
  private receiptFingerprint = '';

  categories = CATEGORIES;
  dosageForms = DOSAGE_FORMS;

  productForm: FormGroup;
  batchForm: FormGroup;

  isAdmin(): boolean {
    return this.authService.isAdmin();
  }

  constructor(
    private fb: FormBuilder,
    private svc: ProductService,
    private authService: AuthService,
    private orderService: OrderService,
    private reportExport: MedicineReportExportService
  ) {
    this.productForm = this.fb.group({
      name: ['', Validators.required],
      unit: ['', Validators.required],
      category: [''],
      dosageForm: [''],
      strength: [''],
      activeIngredient: [''],
      manufacturer: [''],
      storageConditions: [''],
      prescriptionRequired: [false],
      description: [''],
      importPrice: [0, [Validators.required, Validators.min(0)]],
      sellingPrice: [0, [Validators.required, Validators.min(0)]],
      minStockLevel: [10, [Validators.min(0)]]
    });

    this.batchForm = this.fb.group({
      batchNumber: ['', Validators.required],
      expirationDate: ['', Validators.required],
      quantity: [100, [Validators.required, Validators.min(1)]],
      importPrice: [null]
    });
  }

  ngOnInit(): void { this.load(); }

  ngOnDestroy(): void {
    for (const request of Object.values(this.historyRequests)) {
      request?.unsubscribe();
    }
    this.stockHistoryRequest?.unsubscribe();
  }

  load(): void {
    if (this.inventoryState === 'error') {
      this.inventoryState = 'loading';
    }
    if (this.alertsState === 'error') {
      this.alertsState = 'loading';
    }
    this.svc.getAll().subscribe({
      next: res => {
        this.products = res;
        this.totalStock = res.reduce((s, p) => s + p.totalStock, 0);
        this.inventoryState = 'ready';
        this.applyFilter();
      },
      error: () => { this.inventoryState = 'error'; }
    });
    this.svc.getAlerts().subscribe({
      next: res => {
        this.lowStockCount = res.lowStockProducts.length;
        this.expiringCount = res.expiringBatches.length;
        this.expiringProductIds = new Set(res.expiringBatches.map(batch => batch.productId));
        this.alertsState = 'ready';
        this.applyFilter();
      },
      error: () => { this.alertsState = 'error'; }
    });
  }

  get visibleInventoryState(): LoadState {
    if (this.inventoryState === 'ready' && this.activeTab === 'expiring') {
      return this.alertsState;
    }
    return this.inventoryState;
  }

  get lotColumnCount(): number {
    if (this.isAdmin()) {
      return 4;
    }
    return 3;
  }

  clearFilters(): void {
    this.searchQuery = '';
    this.setTab('all');
  }

  trackId(_index: number, row: { id: string }): string {
    return row.id;
  }

  setTab(tab: string): void { this.activeTab = tab; this.applyFilter(); }

  applyFilter(): void {
    let r = this.products;
    const q = this.searchQuery.trim().toLowerCase();
    if (q) r = r.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.activeIngredient ?? '').toLowerCase().includes(q) ||
      (p.manufacturer ?? '').toLowerCase().includes(q) ||
      (p.category ?? '').toLowerCase().includes(q) ||
      (p.batches || []).some(batch => batch.batchNumber.toLowerCase().includes(q))
    );
    if (this.activeTab === 'outOfStock') r = r.filter(p => (p.availableStock ?? p.totalStock) === 0);
    else if (this.activeTab === 'lowStock') r = r.filter(p => p.totalStock < p.minStockLevel);
    else if (this.activeTab === 'expiring') {
      r = r.filter(p => this.expiringProductIds.has(p.id));
    } else if (this.activeTab === 'rx') r = r.filter(p => p.prescriptionRequired);
    this.filtered = r;
  }

  isLowStock(p: ProductDto): boolean { return p.totalStock < p.minStockLevel; }

  openAddModal(): void {
    this.editMode = false;
    this.selectedProductId = null;
    this.productForm.reset({ prescriptionRequired: false, importPrice: 0, sellingPrice: 0, minStockLevel: 10 });
    this.unitConversions = [];
    this.modalError = null;
    this.showProductModal = true;
  }

  openEditModal(p: ProductDto): void {
    this.editMode = true;
    this.selectedProductId = p.id;
    this.productForm.patchValue({
      name: p.name, unit: p.unit, category: p.category ?? '', dosageForm: p.dosageForm ?? '',
      strength: p.strength ?? '', activeIngredient: p.activeIngredient ?? '',
      manufacturer: p.manufacturer ?? '', storageConditions: p.storageConditions ?? '',
      prescriptionRequired: p.prescriptionRequired, description: p.description ?? '',
      importPrice: p.importPrice, sellingPrice: p.sellingPrice, minStockLevel: p.minStockLevel
    });
    this.unitConversions = [];
    if (p.unitConversions) {
      this.unitConversions = p.unitConversions.map(uc => ({ ...uc }));
    }
    this.modalError = null;
    this.showProductModal = true;
  }

  addConversion(): void {
    this.unitConversions.push({
      unitName: '',
      conversionValue: 2,
      sellingPrice: 0
    });
  }

  removeConversion(idx: number): void {
    this.unitConversions.splice(idx, 1);
  }

  saveProduct(): void {
    if (this.productForm.invalid) return;
    this.saving = true;
    this.modalError = null;

    const validConversions = this.unitConversions.filter(uc => uc.unitName && uc.unitName.trim() !== '');

    // Use a fixed default supplier ID - will be loaded dynamically in a full implementation
    const payload: CreateProductRequest = {
      supplierId: '00000000-0000-0000-0000-000000000001',
      ...this.productForm.value,
      unitConversions: validConversions
    };

    const onSuccess = () => { this.showProductModal = false; this.saving = false; this.load(); };
    const onError = (e: any) => { this.saving = false; this.modalError = e.error?.error || 'Không thể lưu sản phẩm.'; };

    if (this.editMode && this.selectedProductId) {
      this.svc.update(this.selectedProductId, payload).subscribe({ next: onSuccess, error: onError });
    } else {
      this.svc.create(payload).subscribe({ next: () => onSuccess(), error: onError });
    }
  }

  deleteProduct(p: ProductDto): void {
    if (!confirm(`Xoá thuốc "${p.name}"?`)) return;
    this.svc.delete(p.id).subscribe({ next: () => this.load() });
  }

  openBatchModal(p: ProductDto): void {
    this.selectedProduct = p;
    this.selectedImportUnit = p.unit;
    this.batchForm.reset({ quantity: 100 });
    this.modalError = null;
    this.showBatchModal = true;
    this.receiptRequestId = '';
    this.receiptFingerprint = '';
  }

  saveBatch(): void {
    if (this.batchForm.invalid || !this.selectedProduct || this.saving) return;
    this.saving = true;
    this.modalError = null;
    const v = this.batchForm.value;
    const finalQty = v.quantity * this.getImportConversionFactor();
    const payload: CreateBatchRequest = {
      batchNumber: v.batchNumber,
      expirationDate: new Date(v.expirationDate).toISOString(),
      quantity: finalQty,
      importPrice: v.importPrice ?? undefined
    };
    const fingerprint = JSON.stringify(payload);
    if (fingerprint !== this.receiptFingerprint) {
      this.receiptRequestId = crypto.randomUUID();
      this.receiptFingerprint = fingerprint;
    }
    payload.requestId = this.receiptRequestId;
    this.svc.addBatch(this.selectedProduct.id, payload).subscribe({
      next: () => { this.showBatchModal = false; this.saving = false; this.load(); },
      error: (e) => { this.saving = false; this.modalError = e.error?.error || 'Không thể nhập lô hàng.'; }
    });
  }

  getImportConversionFactor(): number {
    if (!this.selectedProduct || !this.selectedImportUnit) return 1;
    if (this.selectedImportUnit === this.selectedProduct.unit) return 1;
    const conv = this.selectedProduct.unitConversions?.find(uc => uc.unitName === this.selectedImportUnit);
    if (conv) {
      return conv.conversionValue;
    }
    return 1;
  }

  openHistoryModal(p: ProductDto, event?: Event): void {
    this.selectedProduct = p;
    this.historyTrigger = (event?.currentTarget as HTMLElement | undefined) ?? null;
    this.editTrigger = null;
    this.historyList = [];
    this.auditLogsList = [];
    this.batchesList = [];
    this.editingBatchId = null;
    this.batchSaved = null;
    this.stockHistoryRequest?.unsubscribe();
    this.stockHistoryBatchId = null;
    this.stockHistory = [];
    this.activeHistoryTab = 'batches';

    this.loadHistory(p.id);
    this.loadBatches(p.id, true);
    this.historyDialog.nativeElement.showModal();
  }

  private loadHistory(productId: string): void {
    this.loadHistorySection('sales', this.svc.getProductHistory(productId), rows => { this.historyList = rows; });
    this.loadHistorySection('modifications', this.svc.getProductAuditLogs(productId), rows => { this.auditLogsList = rows; });
  }

  private loadHistorySection<T>(tab: HistoryTab, request: Observable<T>, receive: (rows: T) => void, keepVisible = false): void {
    this.historyRequests[tab]?.unsubscribe();
    if (!keepVisible || this.historyState[tab] !== 'ready') {
      this.historyState[tab] = 'loading';
    }
    this.historyRequests[tab] = request.subscribe({
      next: rows => {
        receive(rows);
        this.historyState[tab] = 'ready';
      },
      error: () => { this.historyState[tab] = 'error'; }
    });
  }

  retryHistory = (): void => {
    if (!this.selectedProduct) {
      return;
    }
    const id = this.selectedProduct.id;
    if (this.activeHistoryTab === 'batches') {
      this.loadBatches(id, true);
    } else if (this.activeHistoryTab === 'sales') {
      this.loadHistorySection('sales', this.svc.getProductHistory(id), rows => { this.historyList = rows; });
    } else {
      this.loadHistorySection('modifications', this.svc.getProductAuditLogs(id), rows => { this.auditLogsList = rows; });
    }
  };

  closeHistory(): void {
    if (!this.batchEditSaving) {
      this.historyDialog.nativeElement.close();
    }
  }

  cancelHistory(event: Event): void {
    if (this.batchEditSaving) {
      event.preventDefault();
    }
  }

  restoreHistoryFocus(): void {
    this.historyTrigger?.focus();
  }

  isExpired(dateStr: string): boolean {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    return dateStr.slice(0, 10) < today;
  }

  startEditBatch(b: BatchDto, event?: Event): void {
    if (this.batchEditSaving || !this.isAdmin()) {
      return;
    }

    this.batchEditMode = 'stock';
    this.editingBatchId = b.id;
    this.editCurrentQuantity = b.currentQuantity;
    this.adjustmentReason = '';
    this.batchEditError = '';
    this.batchSaved = null;
    const trigger = event?.currentTarget as HTMLElement | undefined;
    const menu = trigger?.closest('details');
    this.editTrigger = menu?.querySelector('summary') ?? trigger ?? null;
    if (menu) {
      menu.open = false;
    }
    this.focusEditor('inventory-batch-quantity');
  }

  startRenameBatch(b: BatchDto, event?: Event): void {
    if (this.batchEditSaving || !this.isAdmin()) {
      return;
    }

    this.batchEditMode = 'number';
    this.editingBatchId = b.id;
    this.editBatchNumber = b.batchNumber;
    this.batchEditError = '';
    this.batchSaved = null;
    this.editTrigger = (event?.currentTarget as HTMLElement | undefined) ?? null;
    this.focusEditor('inventory-batch-number');
  }

  private focusEditor(inputId: string): void {
    requestAnimationFrame(() => {
      this.historyDialog?.nativeElement.querySelector<HTMLInputElement>('#' + inputId)?.focus();
    });
  }

  cancelEditBatch(): void {
    if (this.batchEditSaving) {
      return;
    }

    this.editingBatchId = null;
    this.editTrigger?.focus();
  }

  saveEditBatch(b: BatchDto): void {
    if (this.batchEditSaving || !this.isAdmin()) {
      return;
    }
    if (this.batchEditMode === 'number') {
      this.saveBatchNumber(b);
      return;
    }

    if (!Number.isSafeInteger(this.editCurrentQuantity) || this.editCurrentQuantity < 0 || this.adjustmentReason.trim().length < 3) {
      this.batchEditError = 'Nhập số lượng nguyên không âm và lý do ít nhất 3 ký tự.';
      return;
    }
    if (!confirm(`Điều chỉnh lô ${b.batchNumber}: ${b.currentQuantity} → ${this.editCurrentQuantity}. Lý do: ${this.adjustmentReason.trim()}`)) return;
    this.batchEditSaving = true;
    this.svc.adjustStock(b.id, this.editCurrentQuantity, b.currentQuantity, this.adjustmentReason.trim()).subscribe({
      next: (saved) => {
        this.batchEditSaving = false;
        this.editingBatchId = null;
        this.updateBatchRow(saved, 'Đã điều chỉnh tồn');
        this.loadBatches(b.productId);
        this.showStockHistory(b);
        this.load();
      },
      error: (error) => {
        this.batchEditSaving = false;
        this.batchEditError = error.error?.error || 'Không thể điều chỉnh. Tải lại số tồn và thử lại.';
      }
    });
  }

  private saveBatchNumber(b: BatchDto): void {
    const number = this.editBatchNumber.trim();
    if (!number || number.length > 100) {
      this.batchEditError = 'Số lô không được trống và tối đa 100 ký tự.';
      return;
    }
    if (number === b.batchNumber) {
      this.batchEditError = 'Số lô không thay đổi.';
      return;
    }

    this.batchEditSaving = true;
    this.batchEditError = '';
    this.svc.renameBatch(b.id, number, b.batchNumber).subscribe({
      next: (saved) => {
        this.batchEditSaving = false;
        this.editingBatchId = null;
        this.updateBatchRow(saved, 'Đã lưu số lô');
        this.loadBatches(b.productId);
        this.loadHistory(b.productId);
        this.load();
      },
      error: (error) => {
        this.batchEditSaving = false;
        this.batchEditError = error.error?.error || 'Không thể sửa số lô. Tải lại danh sách lô và thử lại.';
      }
    });
  }

  private updateBatchRow(saved: BatchDto, message: string): void {
    this.batchesList = this.batchesList.map(batch => {
      if (batch.id === saved.id) {
        return saved;
      }
      return batch;
    });
    this.batchSaved = { id: saved.id, message };
    requestAnimationFrame(() => this.editTrigger?.focus());
  }

  toggleStockHistory(batch: BatchDto): void {
    if (this.stockHistoryBatchId === batch.id) {
      this.stockHistoryRequest?.unsubscribe();
      this.stockHistoryBatchId = null;
      return;
    }
    this.showStockHistory(batch);
  }

  showStockHistory(batch: BatchDto): void {
    this.stockHistoryRequest?.unsubscribe();
    this.stockHistoryBatchId = batch.id;
    this.stockHistory = [];
    this.stockHistoryState = 'loading';
    this.stockHistoryRequest = this.svc.getStockHistory(batch.id).subscribe({
      next: history => {
        this.stockHistory = history;
        this.stockHistoryState = 'ready';
      },
      error: () => { this.stockHistoryState = 'error'; }
    });
  }

  loadBatches(productId: string, showLoading = false): void {
    this.loadHistorySection('batches', this.svc.getBatches(productId), rows => { this.batchesList = rows; }, !showLoading);
  }

  openReportModal(): void {
    const today = new Date();
    // Default to current month: 1st of month to today
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    this.reportStartDate = `${y}-${m}-${String(today.getDate()).padStart(2, '0')}`;
    
    const d = String(today.getDate()).padStart(2, '0');
    this.reportEndDate = `${y}-${m}-${d}`;
    this.reportFormat = 'xlsx';
    this.showReportModal = true;
  }

  generateReportData(): void {
    if (this.isExportingReport) {
      return;
    }

    if (!this.reportStartDate || !this.reportEndDate) {
      alert('Vui lòng chọn đầy đủ từ ngày - đến ngày.');
      return;
    }

    if (this.reportStartDate > this.reportEndDate) {
      alert('Ngày bắt đầu không được sau ngày kết thúc.');
      return;
    }

    this.isExportingReport = true;
    this.svc.getStockReport(this.reportStartDate, this.reportEndDate).subscribe({
      next: (report) => {
        this.stockCoverage = report.coverageStart || '';
        this.legacyReportNote = '';
        if (report.hasLegacyPeriod) {
          this.legacyReportNote = 'Kỳ trước khi mở sổ: doanh số theo đơn cũ; đơn hủy cũ không rõ thời điểm loại khỏi báo cáo. Tồn đầu, nhập và tiền nhập không đủ dữ liệu; ô trống là chưa xác định. Giá hiển thị là giá hiện tại.';
        }
        this.reportItems = report.items.map((item, index) => ({
          stt: index + 1,
          name: item.name,
          batchNumber: item.batchNumber,
          expirationDate: formatDate(item.expirationDate, 'dd/MM/yyyy', 'en-US'),
          unit: item.unit,
          importPrice: item.importPrice,
          sellingPrice: item.sellingPrice,
          tonDau: item.openingQuantity,
          nhap: this.reportReceipt(item),
          xuat: item.soldQuantity + Math.max(0, -item.adjustedQuantity),
          tonCuoi: item.closingQuantity,
          tienNhapThang: item.receiptAmount,
          thanhTienNhap: item.costAmount,
          thanhTienBan: item.revenueAmount,
          lai: item.revenueAmount - item.costAmount,
          tienTon: item.closingValue
        }));

        // Calculate totals
        this.totalReportValues = {
          importQtyPrice: this.reportItems.reduce((acc, item) => acc + (item.tienNhapThang ?? 0), 0),
          importPriceSum: this.reportItems.reduce((acc, item) => acc + item.thanhTienNhap, 0),
          sellingPriceSum: this.reportItems.reduce((acc, item) => acc + item.thanhTienBan, 0),
          profitSum: this.reportItems.reduce((acc, item) => acc + item.lai, 0),
          totalStockPrice: this.reportItems.reduce((acc, item) => acc + (item.tienTon ?? 0), 0)
        };
        if (report.hasLegacyPeriod) {
          this.totalReportValues.importQtyPrice = null;
          if (this.reportItems.length === 0 || this.reportItems.some(item => item.tienTon === null)) {
            this.totalReportValues.totalStockPrice = null;
          }
        }

        if (this.reportFormat === 'xlsx') {
          this.downloadReportXlsx();
        } else {
          this.isExportingReport = false;
          this.printReportPdf();
        }
      },
      error: (err) => {
        this.isExportingReport = false;
        alert('Không thể tải dữ liệu báo cáo: ' + (err.error?.error || err.message));
      }
    });
  }

  reportReceipt(item: StockReportItem): number | null {
    if (item.receivedQuantity === null) {
      return null;
    }
    return item.receivedQuantity + item.returnedQuantity + Math.max(0, item.adjustedQuantity);
  }

  async downloadReportXlsx(): Promise<void> {
    try {
      await this.reportExport.download(this.reportItems, this.reportStartDate, this.reportEndDate, this.legacyReportNote);
      this.showReportModal = false;
    } catch {
      alert('Không thể tạo file Excel. Vui lòng thử xuất báo cáo lại.');
    } finally {
      this.isExportingReport = false;
    }
  }

  getProductModalTitle(): string {
    if (this.editMode) {
      return 'Cập nhật thuốc';
    }
    return 'Thêm thuốc mới';
  }

  getProductSaveLabel(): string {
    if (this.saving) {
      return 'Đang lưu...';
    }
    return 'Lưu thuốc';
  }

  getBatchSaveLabel(): string {
    if (this.saving) {
      return 'Đang nhập...';
    }
    return 'Xác nhận nhập kho';
  }

  printReportPdf(): void {
    this.showPrintReport = true;
    setTimeout(() => {
      const previousPage = document.body.style.getPropertyValue('page');
      // Apply the report's landscape page only while this report is being printed.
      document.body.style.setProperty('page', 'medicine-report');
      try {
        window.print();
      } finally {
        if (previousPage) {
          document.body.style.setProperty('page', previousPage);
        } else {
          document.body.style.removeProperty('page');
        }
        this.showPrintReport = false;
        this.showReportModal = false;
      }
    }, 200);
  }

  formatDateVietnamese(dateStr: string): string {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  }
}
